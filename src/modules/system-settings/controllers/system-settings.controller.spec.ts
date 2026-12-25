import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '@/modules/auth/guards/jwt-auth.guard';
import { RolesGuard } from '@/modules/auth/guards/roles.guard';
import { SystemSettingsController } from './system-settings.controller';
import { SystemSettingsService } from '../services/system-settings.service';

describe('SystemSettingsController payment QR permissions', () => {
  let app: INestApplication;
  let systemSettings: {
    getPaymentQrUrl: jest.Mock;
    updatePaymentQr: jest.Mock;
    deletePaymentQr: jest.Mock;
    getPaymentSettings: jest.Mock;
    updatePaymentPage: jest.Mock;
    getPaymentImages: jest.Mock;
    updateReceiptExample: jest.Mock;
    deleteReceiptExample: jest.Mock;
  };

  beforeEach(async () => {
    systemSettings = {
      getPaymentQrUrl: jest.fn().mockResolvedValue('https://cdn.example.com/uploads/payment-qr/system.webp'),
      updatePaymentQr: jest.fn().mockResolvedValue({ paymentQrUrl: 'https://cdn.example.com/uploads/payment-qr/new.webp' }),
      deletePaymentQr: jest.fn().mockResolvedValue({ paymentQrUrl: null }),
      getPaymentSettings: jest.fn().mockResolvedValue({
        paymentQrUrl: 'https://cdn.example.com/uploads/payment-qr/system.webp',
        paymentQrUrls: ['https://cdn.example.com/uploads/payment-qr/system.webp'],
        paymentVideoUrl: null,
        paymentPageTexts: { title: 'الدفع والاشتراك' },
      }),
      updatePaymentPage: jest.fn().mockResolvedValue({}),
      getPaymentImages: jest.fn().mockResolvedValue({ paymentQrUrl: null }),
      updateReceiptExample: jest.fn().mockResolvedValue({ receiptExampleUrls: [] }),
      deleteReceiptExample: jest.fn().mockResolvedValue({ receiptExampleUrls: [] }),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [SystemSettingsController],
      providers: [{ provide: SystemSettingsService, useValue: systemSettings }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: any) => {
          const req = context.switchToHttp().getRequest();
          req.user = {
            userId: 'user-1',
            type: req.headers['x-test-role'] === 'TEACHER' ? 'TEACHER' : 'ADMIN',
          };
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useLogger(false);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('allows admin to upload the global QR', async () => {
    await request(app.getHttpServer())
      .patch('/system-settings/payment-qr')
      .set('x-test-role', 'ADMIN')
      .attach('file', Buffer.from([0x89, 0x50, 0x4e, 0x47]), {
        filename: 'qr.png',
        contentType: 'image/png',
      })
      .expect(200);

    expect(systemSettings.updatePaymentQr).toHaveBeenCalledTimes(1);
  });

  it('blocks teacher from uploading the global QR', async () => {
    await request(app.getHttpServer())
      .patch('/system-settings/payment-qr')
      .set('x-test-role', 'TEACHER')
      .attach('file', Buffer.from([0x89, 0x50, 0x4e, 0x47]), {
        filename: 'qr.png',
        contentType: 'image/png',
      })
      .expect(403);

    expect(systemSettings.updatePaymentQr).not.toHaveBeenCalled();
  });

  it('blocks teacher from deleting the global QR', async () => {
    await request(app.getHttpServer())
      .delete('/system-settings/payment-qr')
      .set('x-test-role', 'TEACHER')
      .expect(403);

    expect(systemSettings.deletePaymentQr).not.toHaveBeenCalled();
  });

  it('uploads into the second image slot', async () => {
    await request(app.getHttpServer())
      .patch('/system-settings/payment-qr/2')
      .set('x-test-role', 'ADMIN')
      .attach('file', Buffer.from([0x89, 0x50, 0x4e, 0x47]), {
        filename: 'qr.png',
        contentType: 'image/png',
      })
      .expect(200);

    expect(systemSettings.updatePaymentQr).toHaveBeenCalledWith(expect.anything(), 2);
  });

  it('refuses a slot other than 1 or 2', async () => {
    await request(app.getHttpServer())
      .delete('/system-settings/payment-qr/3')
      .set('x-test-role', 'ADMIN')
      .expect(400);

    expect(systemSettings.deletePaymentQr).not.toHaveBeenCalled();
  });

  it('blocks teacher from deleting the second image', async () => {
    await request(app.getHttpServer())
      .delete('/system-settings/payment-qr/2')
      .set('x-test-role', 'TEACHER')
      .expect(403);

    expect(systemSettings.deletePaymentQr).not.toHaveBeenCalled();
  });

  it('serves the payment page publicly', async () => {
    const res = await request(app.getHttpServer())
      .get('/system-settings/payment-page')
      .expect(200);

    expect(res.body.paymentPageTexts.title).toBe('الدفع والاشتراك');
  });

  it('lets only the admin change the payment page texts', async () => {
    await request(app.getHttpServer())
      .patch('/system-settings/payment-page')
      .set('x-test-role', 'TEACHER')
      .send({ texts: { title: 'x' } })
      .expect(403);
    expect(systemSettings.updatePaymentPage).not.toHaveBeenCalled();

    await request(app.getHttpServer())
      .patch('/system-settings/payment-page')
      .set('x-test-role', 'ADMIN')
      .send({ texts: { title: 'ادفع' } })
      .expect(200);
    expect(systemSettings.updatePaymentPage).toHaveBeenCalledWith(
      expect.objectContaining({ texts: { title: 'ادفع' } }),
    );
  });

  it('the payment images by slot are for the admin only', async () => {
    await request(app.getHttpServer())
      .get('/system-settings/payment-images')
      .set('x-test-role', 'TEACHER')
      .expect(403);
    await request(app.getHttpServer())
      .get('/system-settings/payment-images')
      .set('x-test-role', 'ADMIN')
      .expect(200);
    expect(systemSettings.getPaymentImages).toHaveBeenCalledTimes(1);
  });

  it('the admin uploads and deletes example receipts by slot', async () => {
    await request(app.getHttpServer())
      .patch('/system-settings/receipt-example/2')
      .set('x-test-role', 'ADMIN')
      .attach('file', Buffer.from([0x89, 0x50, 0x4e, 0x47]), {
        filename: 'receipt.png',
        contentType: 'image/png',
      })
      .expect(200);
    expect(systemSettings.updateReceiptExample).toHaveBeenCalledWith(expect.anything(), 2);

    await request(app.getHttpServer())
      .delete('/system-settings/receipt-example/1')
      .set('x-test-role', 'ADMIN')
      .expect(200);
    expect(systemSettings.deleteReceiptExample).toHaveBeenCalledWith(1);
  });

  it('refuses teachers and bad slots for example receipts', async () => {
    await request(app.getHttpServer())
      .delete('/system-settings/receipt-example/1')
      .set('x-test-role', 'TEACHER')
      .expect(403);
    await request(app.getHttpServer())
      .delete('/system-settings/receipt-example/0')
      .set('x-test-role', 'ADMIN')
      .expect(400);
    expect(systemSettings.deleteReceiptExample).not.toHaveBeenCalled();
  });
});
