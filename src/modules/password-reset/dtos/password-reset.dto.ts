import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class VerifyResetCodeDto {
  @ApiProperty({ example: '0912345678' })
  @IsString()
  @MaxLength(20)
  phone: string;

  @ApiProperty({ example: '123456', description: 'The 6-digit code sent by the Telegram bot' })
  @IsString()
  @Matches(/^\s*\d{6}\s*$/, { message: 'الرمز يتكون من 6 أرقام' })
  code: string;
}

export class CompleteResetDto {
  @ApiProperty({ description: 'Token returned by the verify step' })
  @IsString()
  @MaxLength(200)
  resetToken: string;

  @ApiProperty()
  @IsString()
  @MinLength(8, { message: 'كلمة المرور يجب أن تكون 8 أحرف على الأقل' })
  @MaxLength(128)
  newPassword: string;

  @ApiProperty()
  @IsString()
  @MaxLength(128)
  confirmNewPassword: string;
}
