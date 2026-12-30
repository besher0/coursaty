import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MinLength } from 'class-validator';

export class ChangePasswordDto {
  /**
   * No longer checked: a signed-in user changes the password with the new one
   * only. Older apps still send it, so it is accepted and ignored.
   */
  @ApiPropertyOptional({ description: 'Ignored (sent by older app versions)' })
  @IsOptional()
  @IsString()
  currentPassword?: string;

  @ApiProperty({ description: 'New account password' })
  @IsString()
  @MinLength(8)
  newPassword: string;

  @ApiProperty({ description: 'Confirm new account password' })
  @IsString()
  @MinLength(8)
  confirmNewPassword: string;
}
