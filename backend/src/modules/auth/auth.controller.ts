import { Public } from 'common/decorator/access.decorator';
import {
  Body,
  Controller,
  ForbiddenException,
  Get, // Ajoutez Get ici
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { AuthEntity } from './entity/auth.entity';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenGuard } from 'common/guards/refreshToken.guard';
import { Request } from 'express';
import { SignUpDto } from './dto/signup.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { JwtAuthGuard } from 'common/guards/accessToken.guard';
import { Role } from '@prisma/client';

@Controller('auth')
@Public()
@ApiTags('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  @ApiOkResponse({ type: AuthEntity })
  login(@Body() { identifier, password }: LoginDto) {
    return this.authService.login(identifier, password);
  }

  @Post('signup')
  @ApiOkResponse({ type: AuthEntity })
  async signUp(@Body() signUpDto: SignUpDto) {
    // Aucun contrôle spécifique sur le rôle ici, on permet l'inscription pour tous les rôles
    return this.authService.signUp(
      signUpDto.identifier,
      signUpDto.password,
      signUpDto.fullname,
      signUpDto.role ?? Role.ADMIN,
    );
  }

  @UseGuards(RefreshTokenGuard)
  @Get('refresh')
  @ApiOkResponse({ type: AuthEntity })
  refreshTokens(@Req() req: Request) {
    const user = req.user as {
      userId?: string;
      sub?: string;
      refreshToken?: string;
    };
    const userId = user.userId ?? user.sub;
    const refreshToken = user.refreshToken;
    return this.authService.refreshTokens(userId, refreshToken);
  }

  @Post('forgot-password')
  @ApiOkResponse({ description: 'Password reset email sent' })
  async forgotPassword(@Body() forgotPasswordDto: ForgotPasswordDto) {
    await this.authService.requestPasswordReset(forgotPasswordDto.email);
    return { message: 'Password reset email sent' };
  }

  @Post('reset-password/:token')
  @ApiOkResponse({ description: 'Password reset successfully' })
  async resetPassword(
    @Param('token') token: string,
    @Body() resetPasswordDto: ResetPasswordDto,
  ) {
    await this.authService.resetPassword(token, resetPasswordDto.newPassword);
    return { message: 'Password reset successfully' };
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @ApiOkResponse({ description: 'Logout successful' })
  async logout(@Req() req: Request) {
    const user = req.user as { id?: string; userId?: string; sub?: string };
    const userId = user.id ?? user.userId ?? user.sub;
    await this.authService.logout(userId);
    return { message: 'Logout successful' };
  }

  // Ajoutez cette nouvelle route protégée
  @Get('protected')
  @UseGuards(JwtAuthGuard) // Appliquez le guard pour protéger la route
  @ApiOkResponse({ description: 'Accès à une ressource protégée' })
  getProtectedResource(@Req() req: Request) {
    const user = req.user as { userId?: string; sub?: string };
    const userId = user.userId ?? user.sub;
    return {
      message: 'Ceci est une ressource protégée',
      userId: userId,
    };
  }
}
