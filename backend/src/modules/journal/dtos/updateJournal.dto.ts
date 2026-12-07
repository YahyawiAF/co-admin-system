import { ApiProperty, PartialType } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { AddJournalDto } from './createJournal.dto';

export class UpdateJournalDto extends PartialType(AddJournalDto) {
  /** FIXED = staff pin the chosen tarif, even when it did not change (e.g. after an unpaid leave). */
  @IsOptional()
  @IsIn(['FIXED'])
  @ApiProperty({ required: false, enum: ['FIXED'] })
  public pricingMode?: 'FIXED';
}
