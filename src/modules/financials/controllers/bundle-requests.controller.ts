import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { UploadsService } from '../../uploads/uploads.service';
import { ApiCodeException } from '@/common/errors/api-code.exception';
import { BundlePurchaseService } from '../services/bundle-purchase.service';
import {
  CreateBundleRequestWithReceiptDto,
  ListBundleRequestsQueryDto,
} from '../dtos/bundle-request.dto';
import { ReviewSubscriptionRequestDto } from '../dtos/review-subscription-request.dto';
import { RejectSubscriptionRequestDto } from '../dtos/reject-subscription-request.dto';

/** Sham Cash receipts for bundles (the course ones are subscription-requests). */
@ApiTags('financials')
@ApiBearerAuth()
@Controller('financials/bundle-requests')
export class BundleRequestsController {
  constructor(
    private readonly bundles: BundlePurchaseService,
    private readonly uploads: UploadsService,
  ) {}

  @Post('with-receipt')
  @ApiOperation({ summary: 'Upload a payment receipt for a bundle' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['bundleId', 'file'],
      properties: {
        bundleId: { type: 'string', format: 'uuid' },
        note: { type: 'string' },
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file'))
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('STUDENT')
  async createWithReceipt(
    @UploadedFile() file: any,
    @Body() body: CreateBundleRequestWithReceiptDto,
    @Req() req: any,
  ) {
    if (!file) {
      throw new ApiCodeException(
        HttpStatus.BAD_REQUEST,
        'INVALID_RECEIPT_FILE',
        'صورة إيصال الدفع مطلوبة',
      );
    }
    await this.bundles.assertCanRequest(req.user, body.bundleId);
    const receipt = await this.uploads.uploadSubscriptionReceipt(file);
    try {
      const request = await this.bundles.createRequest(req.user, {
        bundleId: body.bundleId,
        receiptUrl: receipt.fileUrl,
        receiptFileName: receipt.fileName,
        receiptMimeType: receipt.mimeType,
        receiptSizeBytes: receipt.sizeBytes,
        note: body.note,
      });
      return { request };
    } catch (error) {
      await this.uploads.deleteSubscriptionReceipt(receipt.storagePath);
      throw error;
    }
  }

  @Get('me')
  @ApiOperation({ summary: "The current student's bundle requests" })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('STUDENT')
  listMine(@Query() query: ListBundleRequestsQueryDto, @Req() req: any) {
    return this.bundles.listMyRequests(req.user, query.status);
  }

  @Get()
  @ApiOperation({ summary: 'Bundle requests (admin)' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  list(@Query() query: ListBundleRequestsQueryDto) {
    return this.bundles.listRequests(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One bundle request (admin)' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  get(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.bundles.getRequest(id);
  }

  @Patch(':id/approve')
  @ApiOperation({ summary: "Approve: subscribes the student to the bundle's courses" })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  approve(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: ReviewSubscriptionRequestDto,
    @Req() req: any,
  ) {
    return this.bundles.approveRequest(id, req.user, body?.adminNote);
  }

  @Patch(':id/reject')
  @ApiOperation({ summary: 'Reject a bundle request with a reason' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  reject(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: RejectSubscriptionRequestDto,
    @Req() req: any,
  ) {
    return this.bundles.rejectRequest(id, req.user, body.adminNote);
  }
}
