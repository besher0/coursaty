import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SubscriptionRequestStatus } from '@prisma/client';
import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class CreateBundleRequestWithReceiptDto {
  @ApiProperty()
  @IsUUID('4')
  bundleId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(400)
  note?: string;
}

export class ListBundleRequestsQueryDto {
  @ApiPropertyOptional({ enum: SubscriptionRequestStatus })
  @IsOptional()
  @IsEnum(SubscriptionRequestStatus)
  status?: SubscriptionRequestStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  studentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  bundleId?: string;
}
