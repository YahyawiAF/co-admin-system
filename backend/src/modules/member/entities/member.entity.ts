import { ApiProperty } from '@nestjs/swagger';
import { Member, MemberAvailability, MemberProfileType, Subscription } from '@prisma/client';
import { Expose } from 'class-transformer';

export class MemberEntity implements Member {
  constructor(partial: Partial<MemberEntity>) {
    Object.assign(this, partial);
  }

  @ApiProperty({ description: 'Unique identifier for the member' })
  id: string;

  /** First visit ever is today ("Nouveau" badge in the admin). */
  @ApiProperty({ required: false })
  isFirstVisitToday?: boolean;

  /** Days with at least one visit (members list) */
  @ApiProperty({ required: false })
  visitDays?: number;

  @ApiProperty({ required: false, nullable: true })
  lastVisitAt?: Date | null;

  /** BACK = came again in the last 14 days · ONCE = one visit day · AWAY = regular gone quiet · NONE = never came */
  @ApiProperty({ required: false })
  returnStatus?: 'BACK' | 'ONCE' | 'AWAY' | 'NONE';

  @ApiProperty({ description: 'Organization this member belongs to' })
  organizationId: string;

  @ApiProperty({ description: 'Email of the member', required: false })
  email: string | null;

  @ApiProperty({ description: 'First name of the member', required: false })
  firstName: string | null;

  @ApiProperty({ description: 'Last name of the member', required: false })
  lastName: string | null;

  @ApiProperty({ description: 'Functionality of the member', required: false })
  functionality: string | null;

  @ApiProperty({ description: 'Biography of the member', required: false })
  bio: string | null;

  @ApiProperty({
    description: 'Profile photo (data URL or http URL)',
    required: false,
  })
  avatarUrl: string | null;

  @ApiProperty({ description: 'Credits associated with the member' })
  credits: number;

  @ApiProperty({ description: 'Phone of the member' })
  phone: string | null;

  @ApiProperty({
    description: 'Password hash for mobile auth',
    required: false,
  })
  passwordHash: string | null;

  @ApiProperty({
    description: 'PIN hash for visitor mobile auth',
    required: false,
  })
  pinHash: string | null;

  sessionVersion: number;

  @ApiProperty({ description: 'Admin-only visitor number', required: false })
  visitorNumber: number | null;

  @ApiProperty({ description: 'Fixed 4-character name tag, e.g. 12AF (not a password)' })
  ref: string;

  @ApiProperty({
    description: 'Subscription plan of the member',
    required: false,
  })
  plan: Subscription;

  @ApiProperty({
    description: 'Timestamp when the member was created',
    required: false,
  })
  createdAt: Date | null;

  @ApiProperty({
    description: 'Timestamp when the member was last updated',
    required: false,
  })
  updatedAt: Date | null;

  @ApiProperty({
    description: 'Timestamp when the member was deleted',
    required: false,
  })
  deletedAt: Date | null;

  @ApiProperty({
    description: 'userId connect member to user',
    required: false,
  })
  userId: number | null;

  @ApiProperty({ description: 'Indicates whether the member is active' })
  isActive: boolean;

  @ApiProperty({ required: false, nullable: true })
  groupId: string | null;

  @ApiProperty({ required: false, nullable: true })
  discountForfait: number | null;

  @ApiProperty({ required: false, nullable: true })
  discountAbonnement: number | null;

  @ApiProperty({ required: false, nullable: true })
  discountSalle: number | null;

  @ApiProperty({ required: false, nullable: true })
  discountOpenSpace: number | null;

  @ApiProperty({
    required: false,
    nullable: true,
    description: 'Last time the member used an app-install promo',
  })
  appInstallPromoClaimedAt: Date | null;

  @ApiProperty({
    type: [String],
    description: 'App-install promos already used (promo ids or "global"), each single-use',
  })
  appInstallPromosUsed: string[];

  @ApiProperty({
    required: false,
    nullable: true,
    description: 'First time the member opened the installed PWA',
  })
  pwaInstalledAt: Date | null;

  @ApiProperty({ required: false, nullable: true })
  rulesAcceptedAt: Date | null;

  @ApiProperty({ required: false, nullable: true })
  rulesAcceptedVersion: number | null;

  @ApiProperty({ enum: MemberProfileType, required: false, nullable: true })
  profileType: MemberProfileType | null;

  @ApiProperty({ required: false, nullable: true })
  profileTypeAt: Date | null;

  @ApiProperty({ required: false, nullable: true })
  heardFrom: string | null;

  @ApiProperty({ required: false, nullable: true })
  heardFromAskedAt: Date | null;

  @ApiProperty({ required: false, nullable: true })
  awayReason: string | null;

  @ApiProperty({ required: false, nullable: true })
  awayReasonAt: Date | null;

  @ApiProperty({ required: false, nullable: true })
  recallAt: Date | null;

  @ApiProperty()
  doNotContact: boolean;

  @ApiProperty({ required: false, nullable: true })
  doNotContactAt: Date | null;

  @ApiProperty({ required: false, nullable: true })
  staffNote: string | null;

  @ApiProperty({ required: false, nullable: true })
  referralCode: string | null;

  @ApiProperty({ required: false, nullable: true })
  referredById: string | null;

  @ApiProperty({ required: false, nullable: true })
  referralRewardedAt: Date | null;

  @ApiProperty({ required: false, nullable: true })
  reviewPromptedAt: Date | null;

  @ApiProperty({ required: false, nullable: true })
  reviewClickedAt: Date | null;

  @ApiProperty({ description: 'Gamification points (credited in PWA only)' })
  points: number;

  @ApiProperty({ required: false, type: [String] })
  skills: string[];

  @ApiProperty({ required: false, type: [String] })
  services: string[];

  @ApiProperty({ required: false, nullable: true })
  linkedinUrl: string | null;

  @ApiProperty({ required: false })
  openToCollaboration: boolean;

  @ApiProperty({ required: false })
  showInDirectory: boolean;

  @ApiProperty({ required: false, enum: MemberAvailability, nullable: true })
  availability: MemberAvailability | null;

  @ApiProperty({ required: false, type: [String] })
  lookingFor: string[];

  @ApiProperty({ required: false, nullable: true })
  todayFocus: string | null;

  @ApiProperty({ required: false, nullable: true })
  todayFocusAt: Date | null;

  @ApiProperty({ required: false })
  shareAttendance: boolean;

  @ApiProperty({
    description:
      'Full name of the member (computed from firstName and lastName)',
  })
  @Expose()
  get fullName(): string {
    return `${this.firstName} ${this.lastName}`;
  }

  @ApiProperty({
    description:
      'Full name of the member (computed from firstName and lastName)',
  })
  @Expose()
  get fullNameWithEmail(): string {
    const fullName = [this.firstName, this.lastName]
      .filter((name) => name)
      .join(' ');
    return fullName || 'Unknown'; // Default to 'Unknown' if both names are missing
  }
}
