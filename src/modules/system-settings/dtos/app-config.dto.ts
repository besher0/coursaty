import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsObject, IsOptional, IsString } from 'class-validator';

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

/** Payment page: send only what changes. */
export class UpdatePaymentPageDto {
  @ApiPropertyOptional({
    description:
      'Texts to change, by key (the others stay). Strings: title, stepsTitle, amountLabel, videoLinkLabel, qrDownloadLabel, courseQrCaption, bundleQrCaption, helpTitle. Lists of steps: courseSteps, bundleSteps.',
    example: { stepsTitle: 'خطوات الاشتراك', courseSteps: ['...', '...'] },
  })
  @IsOptional()
  @IsObject()
  texts?: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Telegram video explaining the payment; null or empty removes it.',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  paymentVideoUrl?: string | null;
}
