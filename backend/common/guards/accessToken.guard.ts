import { Injectable, CanActivate, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from 'database/prisma.service';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService, // Injectez PrismaService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    // Already checked by StaffAccessGuard (admins may be signed in on several devices)
    if ((request as { sessionChecked?: boolean }).sessionChecked) return true;
    const token = this.extractTokenFromHeader(request);

    if (!token) {
      throw new UnauthorizedException('Token manquant');
    }

    // Vérifiez si le token correspond à celui stocké dans la base de données
    const user = await this.prisma.user.findFirst({
      where: { accessToken: token },
    });
    if (!user) {
      throw new UnauthorizedException('Token invalide');
    }

    try {
      const payload = this.jwtService.verify(token);
      // The role of today, not the one from when the token was made
      request.user = { ...payload, role: user.role };
      return true;
    } catch (error) {
      throw new UnauthorizedException('Token invalide ou expiré');
    }
  }

  private extractTokenFromHeader(request: Request): string | undefined {
    const [type, token] = request.headers.authorization?.split(' ') ?? [];
    return type === 'Bearer' ? token : undefined;
  }
}