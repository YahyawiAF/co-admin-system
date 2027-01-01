import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from './../../../database/prisma.service';
import { JwtService } from '@nestjs/jwt';
import { AuthEntity } from './entity/auth.entity';
import * as bcrypt from 'bcrypt';
import { ConfigService } from '@nestjs/config';
import { MailerService } from '@nestjs-modules/mailer';
import { Role } from '@prisma/client'; // Assurez-vous d'importer Role depuis Prisma
import { isEmail, isMobilePhone } from 'class-validator';
import { normalizePermissions } from '../staff/permissions';
import { DAY_CLOSED, StaffAccessGuard } from '../staff/staff-access.guard';

const roundsOfHashing = 10;

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    private configService: ConfigService,
    private mailerService: MailerService,
    private staffAccess: StaffAccessGuard,
  ) {}

  private async membershipsForUser(userId: string) {
    return this.prisma.organizationMembership.findMany({
      where: { userId },
      include: {
        organization: {
          select: { id: true, name: true, slug: true, isActive: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  private async authPayload(user: {
    id: string;
    email: string | null;
    phoneNumber: string | null;
    fullname: string | null;
    role: Role;
  }) {
    const tokens = await this.getTokens(user.id, user.email, user.role);
    await this.updateRefreshToken(user.id, tokens.refreshToken);
    const memberships = await this.membershipsForUser(user.id);
    return {
      ...tokens,
      id: user.id,
      email: user.email,
      phoneNumber: user.phoneNumber,
      fullname: user.fullname,
      role: user.role,
      organizations: memberships.map((m) => ({
        id: m.organization.id,
        name: m.organization.name,
        slug: m.organization.slug,
        isActive: m.organization.isActive,
        membershipRole: m.role,
        ...(user.role === Role.STAFF
          ? { permissions: normalizePermissions(m.permissions) }
          : {}),
      })),
    };
  }

  /**
   * Inscription d'un nouvel utilisateur
   */
  async signUp(
    identifier: string,
    password: string,
    fullname: string,
    role: Role,
  ): Promise<AuthEntity> {
    // Validate identifier format
    if (!isEmail(identifier) && !isMobilePhone(identifier)) {
      throw new BadRequestException(
        'Please enter a valid email address or phone number',
      );
    }

    // Clean the identifier
    const isIdentifierEmail = isEmail(identifier);
    const cleanIdentifier = isIdentifierEmail
      ? identifier.toLowerCase().trim()
      : identifier.replace(/\s+/g, '');

    // Check password strength (optional)
    if (password.length < 8) {
      throw new BadRequestException(
        'Password must be at least 8 characters long',
      );
    }

    // Public signup cannot self-elevate to platform roles
    const safeRole =
      role === Role.SUPER_ADMIN ||
      role === Role.ORG_ADMIN ||
      role === Role.FACILITY_ADMIN ||
      role === Role.ADMIN
        ? Role.USER
        : role === Role.USER
          ? Role.USER
          : Role.USER;

    // Check if identifier already exists
    const existingUser = await this.prisma.user.findFirst({
      where: {
        OR: [
          { email: isIdentifierEmail ? cleanIdentifier : undefined },
          { phoneNumber: !isIdentifierEmail ? cleanIdentifier : undefined },
        ],
      },
    });

    if (existingUser) {
      if (isIdentifierEmail) {
        throw new ForbiddenException(
          'This email address is already registered',
        );
      } else {
        throw new ForbiddenException('This phone number is already registered');
      }
    }

    try {
      const hashedPassword = await this.hashData(password);
      const user = await this.prisma.user.create({
        data: {
          email: isIdentifierEmail ? cleanIdentifier : null,
          phoneNumber: !isIdentifierEmail ? cleanIdentifier : null,
          password: hashedPassword,
          fullname: fullname.trim(),
          role: safeRole,
        },
      });

      return this.authPayload(user) as any;
    } catch (error) {
      this.logger.error(`Signup failed: ${error.message}`);
      throw new InternalServerErrorException(
        'Registration failed. Please try again later.',
      );
    }
  }
  private readonly logger = new Logger(AuthService.name);

  /**
   * Connexion d'un utilisateur
   */
  async login(identifier: string, password: string): Promise<AuthEntity> {
    // First validate the identifier format
    if (!isEmail(identifier) && !isMobilePhone(identifier)) {
      throw new BadRequestException(
        'Please enter a valid email address or phone number',
      );
    }

    // Clean the identifier
    const isIdentifierEmail = isEmail(identifier);
    const cleanIdentifier = isIdentifierEmail
      ? identifier.toLowerCase().trim()
      : identifier.replace(/\s+/g, '');

    // Find user by email or phoneNumber
    const user = await this.prisma.user.findFirst({
      where: {
        OR: [
          { email: isIdentifierEmail ? cleanIdentifier : undefined },
          { phoneNumber: !isIdentifierEmail ? cleanIdentifier : undefined },
        ],
      },
    });

    if (!user) {
      if (isIdentifierEmail) {
        throw new NotFoundException('No account found with this email address');
      } else {
        throw new NotFoundException('No account found with this phone number');
      }
    }

    // Verify password
    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      throw new UnauthorizedException('The password you entered is incorrect');
    }
    if (user.role === Role.STAFF && (!user.isActive || user.deletedAt)) {
      throw new UnauthorizedException('Ce compte employé est désactivé');
    }
    if (user.role === Role.STAFF && (await this.staffAccess.closedToday(user.id))) {
      throw new UnauthorizedException(DAY_CLOSED);
    }

    try {
      const payload = await this.authPayload(user);
      await this.prisma.user.update({
        where: { id: user.id },
        data: { accessToken: payload.accessToken },
      });
      // closedToday() cached the user with the old token
      this.staffAccess.invalidate(user.id);
      return payload as any;
    } catch (error) {
      this.logger.error(`Login failed: ${error.message}`);
      throw new InternalServerErrorException(
        'Login failed. Please try again later.',
      );
    }
  }

  /**
   * Rafraîchir les tokens
   */
  async refreshTokens(
    userId: string,
    refreshToken: string,
  ): Promise<AuthEntity> {
    if (!userId || !refreshToken) {
      throw new ForbiddenException('Access Denied');
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId } });

    if (!user || !user.refreshToken) {
      throw new ForbiddenException('Access Denied');
    }

    const refreshTokenMatches = await bcrypt.compare(
      refreshToken,
      user.refreshToken,
    );
    if (!refreshTokenMatches) throw new ForbiddenException('Access Denied');

    if (user.role === Role.STAFF && (!user.isActive || user.deletedAt)) {
      throw new ForbiddenException('Access Denied');
    }

    // Same payload as login (keeps organizations / permissions) and register the
    // new access token — JwtAuthGuard only accepts the latest stored one.
    const payload = await this.authPayload(user);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { accessToken: payload.accessToken },
    });
    this.staffAccess.invalidate(user.id);
    return payload as any;
  }

  /**
   * Déconnexion d'un utilisateur
   */
  async logout(userId: string): Promise<void> {
    if (!userId) {
      throw new ForbiddenException('Access Denied');
    }
    try {
      await this.prisma.user.update({
        where: { id: userId },
        data: { refreshToken: null, accessToken: null },
      });
      this.staffAccess.invalidate(userId);
    } catch (error) {
      console.error('Error during logout:', error);
      throw new InternalServerErrorException('Failed to logout');
    }
  }

  /**
   * Demande de réinitialisation de mot de passe
   */
  async requestPasswordReset(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { email } });

    if (!user) {
      throw new NotFoundException('Utilisateur non trouvé');
    }

    const resetToken = this.jwtService.sign(
      { userId: user.id, email: user.email },
      {
        secret: this.configService.get<string>('JWT_ACCESS_SECRET'),
        expiresIn: '3h',
      },
    );

    await this.prisma.user.update({
      where: { id: user.id },
      data: { resetPasswordToken: resetToken },
    });

    // 🔁 Ici on génère l'URL en fonction du rôle
    const baseUrl =
      user.role === 'USER'
        ? 'http://localhost:3000/client/reset-password'
        : 'http://localhost:3000/auth/reset-password';

    const resetUrl = `${baseUrl}?token=${resetToken}&role=${user.role.toLowerCase()}`;

    await this.mailerService.sendMail({
      to: email,
      subject: 'Demande de réinitialisation de mot de passe',
      template: 'password-reset',
      context: {
        name: user.fullname,
        resetUrl,
      },
    });
  }

  /**
   * Réinitialisation du mot de passe
   */
  async resetPassword(token: string, newPassword: string): Promise<void> {
    try {
      // Vérifier le token
      const payload = this.jwtService.verify(token, {
        secret: this.configService.get<string>('JWT_ACCESS_SECRET'),
      });

      if (!payload || !payload.email || !payload.userId) {
        throw new ForbiddenException('Jeton invalide');
      }

      // Récupérer l'utilisateur
      const user = await this.prisma.user.findUnique({
        where: { email: payload.email },
      });

      if (!user || user.resetPasswordToken !== token) {
        throw new ForbiddenException('Jeton invalide');
      }

      // Hasher le nouveau mot de passe
      const hashedPassword = await this.hashData(newPassword);

      // Mettre à jour le mot de passe et réinitialiser le token
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          password: hashedPassword,
          resetPasswordToken: null, // Réinitialiser le token après utilisation
        },
      });
    } catch (error) {
      console.error(
        'Erreur lors de la réinitialisation du mot de passe :',
        error.message,
      );
      throw new ForbiddenException('Jeton invalide ou expiré');
    }
  }

  /**
   * Générer les tokens (accessToken et refreshToken)
   */
  async getTokens(userId: string, email: string, role: string) {
    const payload = {
      userId, // ✅ ce champ est utilisé par JwtStrategy
      email,
      role, // optionnel, si tu veux faire du role-based access
    };

    const accessToken = await this.jwtService.signAsync(payload, {
      secret: process.env.JWT_ACCESS_SECRET,
      expiresIn: '7d',
    });

    const refreshToken = await this.jwtService.signAsync(payload, {
      secret: process.env.JWT_REFRESH_SECRET,
      expiresIn: '30d',
    });

    return {
      accessToken,
      refreshToken,
    };
  }

  /**
   * Mettre à jour le refreshToken dans la base de données
   */
  private async updateRefreshToken(
    userId: string,
    refreshToken: string,
  ): Promise<void> {
    const hashedRefreshToken = await this.hashData(refreshToken);
    await this.prisma.user.update({
      where: { id: userId },
      data: { refreshToken: hashedRefreshToken },
    });
  }

  /**
   * Hasher une donnée (mot de passe, token, etc.)
   */
  private hashData(data: string): Promise<string> {
    return bcrypt.hash(data, roundsOfHashing);
  }
}
