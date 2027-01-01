import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../../../common/guards/accessToken.guard';
import { ScanCodeService } from './scan-code.service';

class ScanSeatDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  seatLabel?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  spaceId?: string | null;
}

class LookupDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  code: string;
}

class ScanCheckInDto {
  @IsUUID()
  memberId: string;
}

type Req_ = Parameters<ScanCodeService['actor']>[0];

/** Reception on a phone: « Faire scanner » and « Scanner ». Signed-in team only, inside their organization. */
@Controller('mobile/admin')
@ApiTags('mobile')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
export class ScanCodeController {
  constructor(private readonly scanCodes: ScanCodeService) {}

  @Post('scan-codes')
  async create(@Req() req: Req_, @Body() dto: ScanSeatDto) {
    return this.scanCodes.create(await this.scanCodes.actor(req), dto);
  }

  @Get('scan-codes')
  async recent(@Req() req: Req_) {
    return this.scanCodes.recent(await this.scanCodes.actor(req));
  }

  @Patch('scan-codes/:id/seat')
  async setSeat(@Req() req: Req_, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ScanSeatDto) {
    return this.scanCodes.setSeat(await this.scanCodes.actor(req), id, dto);
  }

  /** POST so the scanned code never lands in an access log */
  @Post('scan-lookup')
  async lookup(@Req() req: Req_, @Body() dto: LookupDto) {
    return this.scanCodes.lookup(await this.scanCodes.actor(req), dto.code);
  }

  @Post('scan-checkin')
  async checkIn(@Req() req: Req_, @Body() dto: ScanCheckInDto) {
    return this.scanCodes.checkIn(await this.scanCodes.actor(req), dto.memberId);
  }
}
