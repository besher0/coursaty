import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

/** Send only the settings to change. */
export class UpdateAppConfigDto {
  @ApiPropertyOptional({
    description:
      'Show paid content (prices, buy buttons, code activation, QR payment, points of sale, locked lessons) in the iPhone app.',
  })
  @IsOptional()
  @IsBoolean()
  iosPaidContentVisible?: boolean;

  @ApiPropertyOptional({
    description:
      'Bundles: take the courses a student already has off the bundle price (shown on the bundle details page).',
  })
  @IsOptional()
  @IsBoolean()
  bundleOwnedCoursesDeduction?: boolean;
}
