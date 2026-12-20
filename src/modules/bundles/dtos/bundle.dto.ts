import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class CreateBundleDto {
  @ApiProperty({ description: 'The college the bundle is sold in' })
  @IsUUID('4')
  collegeId: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({ description: 'From POST uploads/files' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  imageUrl?: string;

  @ApiProperty({
    description:
      'Bundle price after discount (at most the sum of its course prices). The discount is worked out from it.',
    example: 120000,
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  price: number;

  @ApiProperty({ description: 'Shown in the app until this date' })
  @IsISO8601()
  expiresAt: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  courseIds: string[];
}

export class UpdateBundleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(1000)
  imageUrl?: string | null;

  @ApiPropertyOptional({ description: 'A later date shows an expired bundle again' })
  @IsOptional()
  @IsISO8601()
  expiresAt?: string;

  @ApiPropertyOptional({ description: 'Bundle price after discount; can change at any time' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  price?: number;

  @ApiPropertyOptional({ type: [String], description: 'Only before the first sale, request or code batch' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  courseIds?: string[];
}

export class AdminBundlesQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  collegeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  universityId?: string;

  @ApiPropertyOptional({ enum: ['active', 'expired', 'all'], default: 'all' })
  @IsOptional()
  @IsIn(['active', 'expired', 'all'])
  status?: 'active' | 'expired' | 'all';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class BundleCourseOptionsQueryDto {
  @ApiProperty()
  @IsUUID('4')
  collegeId: string;

  @ApiPropertyOptional({ description: 'AcademicYear id' })
  @IsOptional()
  @IsUUID('4')
  academicYearId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  seasonId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  subjectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  teacherId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class StudentBundlesQueryDto {
  @ApiPropertyOptional({ description: 'Defaults to the student\'s college; guests send theirs' })
  @IsOptional()
  @IsUUID('4')
  collegeId?: string;

  @ApiPropertyOptional({ description: 'AcademicYear id (absent: all years)' })
  @IsOptional()
  @IsUUID('4')
  academicYearId?: string;

  @ApiPropertyOptional({ description: 'Season id (absent: all semesters)' })
  @IsOptional()
  @IsUUID('4')
  seasonId?: string;

  @ApiPropertyOptional({ enum: ['relevant', 'newest'], default: 'relevant' })
  @IsOptional()
  @IsIn(['relevant', 'newest'])
  sort?: 'relevant' | 'newest';

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}
