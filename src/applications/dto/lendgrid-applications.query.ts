import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

export class LendGridApplicationsQuery {
  @Type(() => Number) @IsInt() @Min(1) @Max(1000000)
  page = 1;

  @Type(() => Number) @IsIn([10, 20, 50, 100])
  limit = 10;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(2147483647)
  companyId?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(2147483647)
  appliedBy?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(2147483647)
  appliedByPartnerId?: number;

  @IsOptional() @IsString() @MaxLength(255) @Matches(/\S/)
  source?: string;

  @IsOptional() @IsString() @MaxLength(120)
  search?: string;

  @IsOptional() @IsString() @MaxLength(80)
  loanType?: string;

  @IsOptional() @IsString() @MaxLength(80)
  loanStatus?: string;

  @IsOptional() @IsString() @MaxLength(80)
  fileStatus?: string;

  @IsOptional() @IsString() @MaxLength(80)
  leadType?: string;

  @IsOptional() @IsIn(['picked', 'unpicked'])
  pickup?: 'picked' | 'unpicked';

  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true })
  startDate?: string;

  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true })
  endDate?: string;
}
