import { ApiProperty } from '@nestjs/swagger';

export class FacilityEntity {
  constructor(partial: Partial<FacilityEntity>) {
    Object.assign(this, partial);
  }

  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  numtel: string;

  @ApiProperty()
  email: string;

  @ApiProperty()
  adresse: string;

  @ApiProperty({
    example: 'https://example.com/logo.png',
    required: false,
  })
  logo?: string;

  @ApiProperty({
    description: 'Nombre total de places disponibles',
  })
  nbrPlaces: number;

  @ApiProperty()
  socialNetworks: Record<string, string>;

  @ApiProperty()
  places: Record<string, number>;

  @ApiProperty({
    enum: ['ADMIN_ASSIGN', 'VISITOR_CHOOSE', 'AUTO_ASSIGN'],
    required: false,
  })
  mobileSeatMode?: 'ADMIN_ASSIGN' | 'VISITOR_CHOOSE' | 'AUTO_ASSIGN';

  @ApiProperty({ required: false })
  receptionAway?: boolean;

  @ApiProperty({ required: false, nullable: true })
  receptionAwayStartedAt?: Date | string | null;

  @ApiProperty({ required: false })
  appInstallGlobalPromoActive?: boolean;

  @ApiProperty({
    required: false,
    nullable: true,
    enum: ['PERCENT', 'FIXED_DT'],
  })
  appInstallGlobalPromoKind?: 'PERCENT' | 'FIXED_DT' | null;

  @ApiProperty({ required: false, nullable: true })
  appInstallGlobalPromoValue?: number | null;

  @ApiProperty({ required: false, isArray: true })
  appInstallGlobalPromoScopes?: string[];

  @ApiProperty({ required: false })
  sessionWarnBeforeMin?: number;

  @ApiProperty({ required: false })
  autoTierGraceMin?: number;

  @ApiProperty({ required: false })
  fixedGraceMin?: number;

  @ApiProperty({ required: false })
  overtimeSurchargeDt?: number;

  @ApiProperty({ required: false })
  overtimeNextTierMin?: number;

  @ApiProperty({ required: false })
  hourlyOvertimePassHours?: number;

  @ApiProperty({ required: false })
  hourlyOvertimeDt?: number;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}
