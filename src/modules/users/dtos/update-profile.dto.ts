import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsEnum, IsOptional, IsString, Matches, MaxLength } from "class-validator";

export enum UserGender {
  MALE = "MALE",
  FEMALE = "FEMALE",
}

export class UpdateProfileDto {
  // User fields
  @ApiPropertyOptional({ enum: UserGender, description: "User gender" })
  @IsEnum(UserGender)
  @IsOptional()
  gender?: UserGender;

  @ApiPropertyOptional({ description: "FCM token for push notifications" })
  @IsString()
  @IsOptional()
  fcmToken?: string;

  @ApiPropertyOptional({ description: "Phone number" })
  @IsString()
  @IsOptional()
  @Matches(/^\d{10}$/, { message: "phone must be exactly 10 digits" })
  phone?: string;

  // Student fields (optional, only for students)
  @ApiPropertyOptional({ description: "Student name" })
  @IsString()
  @IsOptional()
  name?: string;

  @ApiPropertyOptional({
    description:
      "Student university number (or first-year subscription number). Unique among active enrollments of the same university and college.",
  })
  @IsString()
  @IsOptional()
  @MaxLength(30)
  universityNumber?: string;

  // Teacher fields (optional, only for teachers)
  @ApiPropertyOptional({ description: "Teacher description" })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiPropertyOptional({ description: "Teacher image URL" })
  @IsString()
  @IsOptional()
  image?: string;

  @ApiPropertyOptional({ description: "Teacher Instagram URL" })
  @IsString()
  @IsOptional()
  instagramUrl?: string;

  @ApiPropertyOptional({
    description:
      "Teacher Telegram username («name», «@name» or a t.me link; stored without «@»). Empty text removes it. Students see it on the course page.",
    example: "ahmad_teacher",
  })
  @IsString()
  @IsOptional()
  @MaxLength(64)
  telegramUsername?: string;
}
