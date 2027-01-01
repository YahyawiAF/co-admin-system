import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  MinLength,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MemberAvailability, VisitRequestType } from '@prisma/client';

export class MobileRegisterDto {
  @ApiProperty({ example: '20123456' })
  @IsString()
  @IsNotEmpty()
  phone: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(4)
  password?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  firstName?: string;

  @ApiProperty({
    description: 'If true, password is required (subscription flow)',
  })
  @IsBoolean()
  requirePassword: boolean;

  @ApiPropertyOptional({
    description: 'Organization slug for tenant isolation',
  })
  @IsOptional()
  @IsString()
  orgSlug?: string;
}

export class QuickRegisterDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  orgSlug: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  firstName: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  lastName?: string;

  @ApiProperty({ example: '+21620123456' })
  @IsString()
  @IsNotEmpty()
  phone: string;
}

export class MobileLoginDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  phone: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  password?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  orgSlug?: string;
}

export class StartDaySessionDto {
  /** Space of the chosen seat: the same label can exist in two spaces */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  seatSpaceId?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  memberId: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  priceId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  spaceId?: string;

  @ApiPropertyOptional({ enum: ['open', 'salle', 'all', 'none'] })
  @IsOptional()
  @IsIn(['open', 'salle', 'all', 'none'])
  reserveKind?: 'open' | 'salle' | 'all' | 'none';

  @ApiPropertyOptional({ description: 'Hours billed for HOURLY tarifs' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.25)
  hours?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  tableId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  seatLabel?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  seatLabels?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  groupVisitId?: string;
  /** Gift-with-pass promos the client said yes to (others offered = declined) */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  bundleIds?: string[];
}

export class StartSubscriptionDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  memberId: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  priceId: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isPayed?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reservedSeatLabel?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reservedSeatSpaceId?: string;
}

export class CheckoutSessionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPayed?: boolean;

  /** Real departure time (forgotten checkout). Must be in the past. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  leaveAt?: string;

  /** Part of the visit price given away ("Offert", DT) when paying now. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  offeredAmount?: number;
}

export class StartAutoSessionDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  memberId: string;

  /** Code of the QR a staff member showed (« Faire scanner ») */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  scanCode?: string;
}

export class FixSessionTariffDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  priceId: string;

  /** Admin can pick any pack; members only packs longer than elapsed time */
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  byAdmin?: boolean;

  /** Required when the member changes their own session from the app */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  memberId?: string;
  /** Gift-with-pass promos the client said yes to (others offered = declined) */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  bundleIds?: string[];
}

export class QuickCheckInDto {
  /** Space of the chosen seat: the same label can exist in two spaces */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  seatSpaceId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  memberId?: string;

  /** Required unless `auto` (then the first pass of the ladder is used) */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  priceId?: string;

  /** Auto tarif: the price follows the pass ladder (2h → 4h → …) at checkout */
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  auto?: boolean;

  /** Real arrival time when the visitor came earlier (ISO, not in the future) */
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  startedAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  firstName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  lastName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  createdbyUserID?: string;

  /** Walk-in with no Member row */
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  anonymous?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  guestName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  spaceId?: string;

  @ApiPropertyOptional({ enum: ['open', 'salle', 'all', 'none'] })
  @IsOptional()
  @IsIn(['open', 'salle', 'all', 'none'])
  reserveKind?: 'open' | 'salle' | 'all' | 'none';

  @ApiPropertyOptional({ description: 'Hours billed for HOURLY tarifs' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.25)
  hours?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  tableId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  seatLabel?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  seatLabels?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  groupVisitId?: string;

  @ApiPropertyOptional({
    description: 'Book this seat under another member (group extras)',
  })
  @IsOptional()
  @IsString()
  bookForMemberId?: string;
  /** Gift-with-pass promos the client said yes to (others offered = declined) */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  bundleIds?: string[];
}

export class BookSpaceDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  memberId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  spaceId?: string;

  @ApiPropertyOptional({ enum: ['open', 'salle', 'all'] })
  @IsOptional()
  @IsIn(['open', 'salle', 'all'])
  kind?: 'open' | 'salle' | 'all';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  tableId?: string;
}

export class CreateVisitRequestDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  memberId: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  priceId: string;

  @ApiProperty({ enum: VisitRequestType })
  @IsEnum(VisitRequestType)
  type: VisitRequestType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  seatLabel?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  spaceId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  occupyWhole?: boolean;

  /** Gift-with-pass promos the client said yes to (others offered = declined) */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  bundleIds?: string[];
}

export class ClaimSeatDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  memberId: string;

  @ApiProperty({ description: 'Seat label on the floor plan' })
  @IsString()
  @IsNotEmpty()
  seatLabel: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  spaceId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  orgSlug?: string;
}

export class UpdateMobileProfileDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  memberId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  firstName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  lastName?: string;

  @ApiPropertyOptional({ description: 'Job / métier' })
  @IsOptional()
  @IsString()
  functionality?: string;

  @ApiPropertyOptional({ description: 'Skills / compétences' })
  @IsOptional()
  @IsString()
  bio?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  avatarUrl?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  skills?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  services?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  linkedinUrl?: string;

  @ApiPropertyOptional({ enum: MemberAvailability, nullable: true })
  @IsOptional()
  @IsEnum(MemberAvailability)
  availability?: MemberAvailability | null;

  @ApiPropertyOptional({ type: [String], description: 'Recherche / looking for' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  lookingFor?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  openToCollaboration?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  showInDirectory?: boolean;

  @ApiPropertyOptional({
    description: '"Focus du jour" — short status while on site (null clears)',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  todayFocus?: string | null;

  @ApiPropertyOptional({
    description: 'Opt-in: show streak & level on the public profile',
  })
  @IsOptional()
  @IsBoolean()
  shareAttendance?: boolean;
}

export class CreateStaffMessageDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  memberId: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  text: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fromUserId?: string;
}

export class CreateCommunityMessageDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  fromMemberId: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  toMemberId: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  text: string;
}

export class CreateMobileOrderDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  memberId: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  productId: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  quantity?: number;
}

export class UpdateMobileOrderDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  memberId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  quantity?: number;
}

export class ScanInDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  memberId: string;
}

export class MoveSeatDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  memberId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fromSeatLabel?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  toSeatLabel: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fromSpaceId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  toSpaceId?: string;
}

export class AwardPointsDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  memberId: string;

  @ApiProperty({ enum: ['INSTALL_PWA'] })
  @IsIn(['INSTALL_PWA'])
  event: 'INSTALL_PWA';

  @ApiProperty({
    description: 'True when running as installed PWA (credits points to member)',
  })
  @IsBoolean()
  isPwa: boolean;
}

export class ClaimPendingPointsDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  memberId: string;

  @ApiProperty({ description: 'Must be true — only PWA can claim' })
  @IsBoolean()
  isPwa: boolean;
}

export class AdjustPointsDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  memberId: string;

  @ApiProperty({ description: 'Positive to grant, negative to revoke' })
  @IsNumber()
  delta: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  note?: string;
}

export class RedeemVisitPointsDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  journalId: string;

  @ApiProperty({
    description: 'Points to apply (1000 pts = 1 DT, whole blocks only)',
  })
  @IsNumber()
  points: number;

  @ApiPropertyOptional({
    description:
      'Amount due in DT as shown in the Régler dialog (departure / pass picked there)',
  })
  @IsOptional()
  @IsNumber()
  dueDt?: number;

  @ApiPropertyOptional({
    description:
      'false = only debit the points; the Régler dialog marks the visit paid right after',
  })
  @IsOptional()
  @IsBoolean()
  settle?: boolean;
}
