import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiBodyOptions,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '@/modules/auth/guards/jwt-auth.guard';
import { RolesGuard } from '@/modules/auth/guards/roles.guard';
import { Roles } from '@/modules/auth/roles.decorator';
import {
  PaymentQrSlot,
  SystemSettingsService,
} from '../services/system-settings.service';
import { UpdateAppConfigDto, UpdatePaymentPageDto } from '../dtos/app-config.dto';

function qrSlot(slot: number): PaymentQrSlot {
  if (slot !== 1 && slot !== 2) {
    throw new BadRequestException('رقم الصورة يجب أن يكون 1 أو 2');
  }
  return slot;
}

const QR_FILE_BODY: ApiBodyOptions = {
  schema: {
    type: 'object',
    required: ['file'],
    properties: {
      file: { type: 'string', format: 'binary' },
    },
  },
};

@ApiTags('system-settings')
@Controller('system-settings')
export class SystemSettingsController {
  constructor(private readonly systemSettings: SystemSettingsService) {}

  // Public: the apps read it before anyone signs in.
  @Get('app-config')
  @ApiOperation({ summary: 'App settings (e.g. whether the iPhone app shows paid content)' })
  getAppConfig() {
    return this.systemSettings.getAppConfig();
  }

  @Patch('app-config')
  @ApiOperation({ summary: 'Change app settings (admin only)' })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  updateAppConfig(@Body() dto: UpdateAppConfigDto) {
    return this.systemSettings.updateAppConfig(dto);
  }

  // Public: what the payment page shows (images, video, texts).
  @Get('payment-page')
  @ApiOperation({
    summary: 'Payment page: account images, help video and texts',
  })
  getPaymentPage() {
    return this.systemSettings.getPaymentSettings();
  }

  @Patch('payment-page')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Change the payment page texts and/or help video (admin only)',
  })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  updatePaymentPage(@Body() dto: UpdatePaymentPageDto) {
    return this.systemSettings.updatePaymentPage(dto);
  }

  @Get('payment-qr')
  @ApiOperation({ summary: 'Get the global payment QR URL' })
  @ApiOkResponse({ description: 'Global payment QR URL' })
  async getPaymentQr() {
    const { paymentQrUrl, paymentQrUrls } =
      await this.systemSettings.getPaymentSettings();
    return { paymentQrUrl, paymentQrUrls };
  }

  @Patch('payment-qr')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Upload or replace the global payment QR image' })
  @ApiConsumes('multipart/form-data')
  @ApiBody(QR_FILE_BODY)
  @UseInterceptors(FileInterceptor('file'))
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  updatePaymentQr(@UploadedFile() file: any) {
    return this.systemSettings.updatePaymentQr(file);
  }

  @Patch('payment-qr/:slot')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Upload or replace account image 1 or 2 of the payment page',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody(QR_FILE_BODY)
  @UseInterceptors(FileInterceptor('file'))
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  updatePaymentQrSlot(
    @Param('slot', ParseIntPipe) slot: number,
    @UploadedFile() file: any,
  ) {
    return this.systemSettings.updatePaymentQr(file, qrSlot(slot));
  }

  @Delete('payment-qr')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete the global payment QR image' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  deletePaymentQr() {
    return this.systemSettings.deletePaymentQr();
  }

  @Delete('payment-qr/:slot')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete account image 1 or 2 of the payment page' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  deletePaymentQrSlot(@Param('slot', ParseIntPipe) slot: number) {
    return this.systemSettings.deletePaymentQr(qrSlot(slot));
  }

  /** Admin: every image slot of the payment and receipt pages, by slot. */
  @Get('payment-images')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Account images (1, 2) and example receipts (1, 2), by slot',
  })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  getPaymentImages() {
    return this.systemSettings.getPaymentImages();
  }

  @Patch('receipt-example/:slot')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Upload or replace example receipt 1 or 2 (receipt upload page)',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody(QR_FILE_BODY)
  @UseInterceptors(FileInterceptor('file'))
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  updateReceiptExample(
    @Param('slot', ParseIntPipe) slot: number,
    @UploadedFile() file: any,
  ) {
    return this.systemSettings.updateReceiptExample(file, qrSlot(slot));
  }

  @Delete('receipt-example/:slot')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete example receipt 1 or 2' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  deleteReceiptExample(@Param('slot', ParseIntPipe) slot: number) {
    return this.systemSettings.deleteReceiptExample(qrSlot(slot));
  }
}
