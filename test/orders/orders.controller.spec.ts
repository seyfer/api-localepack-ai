import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { OrdersController } from '../../src/orders/orders.controller';
import { OrdersService } from '../../src/orders/services/orders.service';
import { AdminOrdersService } from '../../src/orders/services/admin-orders.service';

/**
 * Helper: extract the multer fileFilter callback from the interceptor class
 * stored in NestJS method-level metadata for @UseInterceptors(FileInterceptor/FilesInterceptor).
 *
 * FileInterceptor/FilesInterceptor close over `localOptions` (which contains fileFilter)
 * and pass it into `multer({ ...options, ...localOptions })` inside the constructor.
 * We instantiate the interceptor class (passing empty options) and read the fileFilter
 * from the resulting multer instance's internal storage.
 */
function getFileFilterFromMethodMetadata(
  target: any,
  methodName: string,
  interceptorIndex = 0,
): ((req: any, file: any, cb: any) => void) | undefined {
  const interceptors: any[] =
    Reflect.getMetadata('__interceptors__', target[methodName]) || [];
  const InterceptorClass = interceptors[interceptorIndex];
  if (!InterceptorClass) return undefined;

  // Instantiate the interceptor — the constructor creates a multer instance
  // with the localOptions baked in (including fileFilter).
  const instance = new InterceptorClass({});
  // multer stores options internally; the fileFilter lives on the multer instance
  // at multer.fileFilter (multer 1.x stores it as a direct property after Object.assign).
  return instance.multer?.fileFilter;
}

describe('OrdersController', () => {
  let controller: OrdersController;

  const mockOrdersService = {
    processFileUpload: vi.fn(),
    processMultiFileUpload: vi.fn(),
    getOrderWithFileInfo: vi.fn(),
    checkout: vi.fn(),
    getTranslationsStatus: vi.fn(),
    getZipStatus: vi.fn(),
    getDownloadUrl: vi.fn(),
    findByUuid: vi.fn(),
  };

  const mockAdminOrdersService = {
    retryFailedOrder: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [OrdersController],
      providers: [
        { provide: OrdersService, useValue: mockOrdersService },
        { provide: AdminOrdersService, useValue: mockAdminOrdersService },
      ],
    }).compile();

    controller = module.get<OrdersController>(OrdersController);
  });

  /* ================================================================ */
  /*  uploadFile                                                       */
  /* ================================================================ */
  describe('uploadFile', () => {
    const mockFile = {
      originalname: 'messages.json',
      mimetype: 'application/json',
      buffer: Buffer.from('{}'),
      size: 2,
    } as Express.Multer.File;

    const mockReq = { orderUUID: 'order-uuid-123' };
    const dto = { orderUUID: 'order-uuid-123' };

    it('should throw BadRequestException when file is null', async () => {
      await expect(
        controller.uploadFile(null as any, dto as any, mockReq),
      ).rejects.toThrow(BadRequestException);
      await expect(
        controller.uploadFile(null as any, dto as any, mockReq),
      ).rejects.toThrow('FILE_REQUIRED');
    });

    it('should delegate to ordersService.processFileUpload', async () => {
      const expected = { messageCount: 10, detectedLanguage: 'en' };
      mockOrdersService.processFileUpload.mockResolvedValue(expected);

      const result = await controller.uploadFile(mockFile, dto as any, mockReq);

      expect(result).toEqual(expected);
      expect(mockOrdersService.processFileUpload).toHaveBeenCalledWith(
        'order-uuid-123',
        mockFile,
        undefined,
        undefined,
      );
    });

    it('should pass extensionName to service', async () => {
      mockOrdersService.processFileUpload.mockResolvedValue({});
      const dtoWithName = { ...dto, extensionName: 'My Extension' };

      await controller.uploadFile(mockFile, dtoWithName as any, mockReq);

      expect(mockOrdersService.processFileUpload).toHaveBeenCalledWith(
        'order-uuid-123',
        mockFile,
        'My Extension',
        undefined,
      );
    });
  });

  /* ================================================================ */
  /*  getOrder                                                         */
  /* ================================================================ */
  describe('getOrder', () => {
    it('should return order when found', async () => {
      const order = { uuid: 'abc', status: 'COMPLETED' };
      mockOrdersService.getOrderWithFileInfo.mockResolvedValue(order);

      const result = await controller.getOrder('abc');
      expect(result).toEqual(order);
    });

    it('should throw BadRequestException when order not found', async () => {
      mockOrdersService.getOrderWithFileInfo.mockResolvedValue(null);

      await expect(controller.getOrder('missing')).rejects.toThrow(
        BadRequestException,
      );
      await expect(controller.getOrder('missing')).rejects.toThrow(
        'ORDER_NOT_FOUND',
      );
    });
  });

  /* ================================================================ */
  /*  checkout                                                         */
  /* ================================================================ */
  describe('checkout', () => {
    it('should delegate to ordersService.checkout', async () => {
      const dto = { orderUUID: 'uuid', email: 'user@test.com' };
      const expected = { checkoutUrl: 'https://stripe.com/checkout' };
      mockOrdersService.checkout.mockResolvedValue(expected);

      const result = await controller.checkout(dto as any);
      expect(result).toEqual(expected);
      expect(mockOrdersService.checkout).toHaveBeenCalledWith(dto);
    });
  });

  /* ================================================================ */
  /*  retryOrder                                                       */
  /* ================================================================ */
  describe('retryOrder', () => {
    it('should throw when order was already downloaded', async () => {
      mockOrdersService.findByUuid.mockResolvedValue({
        uuid: 'abc',
        downloadedAt: new Date(),
      });

      await expect(controller.retryOrder('abc')).rejects.toThrow(
        BadRequestException,
      );
      await expect(controller.retryOrder('abc')).rejects.toThrow(
        'ORDER_RETRY_AFTER_DOWNLOAD',
      );
    });

    it('should delegate retryFailedOrder when order not downloaded', async () => {
      mockOrdersService.findByUuid.mockResolvedValue({
        uuid: 'abc',
        downloadedAt: null,
      });
      mockAdminOrdersService.retryFailedOrder.mockResolvedValue({
        success: true,
      });

      const result = await controller.retryOrder('abc');
      expect(result).toEqual({ success: true });
      expect(mockAdminOrdersService.retryFailedOrder).toHaveBeenCalledWith(
        'abc',
      );
    });

    it('should delegate retryFailedOrder when order not found (null)', async () => {
      mockOrdersService.findByUuid.mockResolvedValue(null);
      mockAdminOrdersService.retryFailedOrder.mockResolvedValue({
        success: true,
      });

      const result = await controller.retryOrder('abc');
      expect(result).toEqual({ success: true });
    });
  });

  /* ================================================================ */
  /*  getTranslationsStatus                                            */
  /* ================================================================ */
  describe('getTranslationsStatus', () => {
    it('should delegate to ordersService', async () => {
      const expected = { completedLanguages: 5, totalLanguages: 10 };
      mockOrdersService.getTranslationsStatus.mockResolvedValue(expected);

      const result = await controller.getTranslationsStatus('uuid');
      expect(result).toEqual(expected);
    });
  });

  /* ================================================================ */
  /*  getZipStatus                                                     */
  /* ================================================================ */
  describe('getZipStatus', () => {
    it('should delegate to ordersService', async () => {
      const expected = { ready: true };
      mockOrdersService.getZipStatus.mockResolvedValue(expected);

      const result = await controller.getZipStatus('uuid');
      expect(result).toEqual(expected);
    });
  });

  /* ================================================================ */
  /*  getDownloadUrl                                                   */
  /* ================================================================ */
  describe('getDownloadUrl', () => {
    it('should delegate to ordersService', async () => {
      const expected = { url: 'https://download.url' };
      mockOrdersService.getDownloadUrl.mockResolvedValue(expected);

      const result = await controller.getDownloadUrl('uuid');
      expect(result).toEqual(expected);
    });
  });

  /* ================================================================ */
  /*  uploadFiles  (POST /upload-files)                                */
  /* ================================================================ */
  describe('uploadFiles', () => {
    const mockReq = { orderUUID: 'order-uuid-456' };
    const dto = { orderUUID: 'order-uuid-456' };

    const makeFile = (name: string): Express.Multer.File =>
      ({
        originalname: name,
        mimetype: 'application/json',
        buffer: Buffer.from('{}'),
        size: 2,
      }) as Express.Multer.File;

    it('should throw BadRequestException when files is null', async () => {
      await expect(
        controller.uploadFiles(null as any, dto as any, mockReq),
      ).rejects.toThrow(BadRequestException);
      await expect(
        controller.uploadFiles(null as any, dto as any, mockReq),
      ).rejects.toThrow('FILE_REQUIRED');
    });

    it('should throw BadRequestException when files array is empty', async () => {
      await expect(
        controller.uploadFiles([], dto as any, mockReq),
      ).rejects.toThrow(BadRequestException);
      await expect(
        controller.uploadFiles([], dto as any, mockReq),
      ).rejects.toThrow('FILE_REQUIRED');
    });

    it('should delegate to ordersService.processMultiFileUpload', async () => {
      const files = [makeFile('common.json'), makeFile('home.json')];
      const expected = { messageCount: 25, detectedLanguage: 'en' };
      mockOrdersService.processMultiFileUpload.mockResolvedValue(expected);

      const result = await controller.uploadFiles(files, dto as any, mockReq);

      expect(result).toEqual(expected);
      expect(mockOrdersService.processMultiFileUpload).toHaveBeenCalledWith(
        'order-uuid-456',
        files,
        undefined,
        undefined,
      );
    });

    it('should pass extensionName and formatType to service', async () => {
      const files = [makeFile('ns.json')];
      mockOrdersService.processMultiFileUpload.mockResolvedValue({});
      const dtoFull = {
        ...dto,
        extensionName: 'My App',
        formatType: 'i18next',
      };

      await controller.uploadFiles(files, dtoFull as any, mockReq);

      expect(mockOrdersService.processMultiFileUpload).toHaveBeenCalledWith(
        'order-uuid-456',
        files,
        'My App',
        'i18next',
      );
    });
  });

  /* ================================================================ */
  /*  uploadFile fileFilter (JSON + YAML)                              */
  /* ================================================================ */
  describe('uploadFile fileFilter', () => {
    let fileFilter: (req: any, file: any, cb: any) => void;

    beforeEach(() => {
      const extracted = getFileFilterFromMethodMetadata(
        OrdersController.prototype,
        'uploadFile',
      );
      // If multer internals change and we cannot extract it, skip gracefully
      if (!extracted) {
        throw new Error(
          'Could not extract fileFilter from uploadFile interceptor metadata',
        );
      }
      fileFilter = extracted;
    });

    it('should accept a JSON file by mimetype', () => {
      const cb = vi.fn();
      fileFilter(
        {},
        { originalname: 'messages.json', mimetype: 'application/json' },
        cb,
      );
      expect(cb).toHaveBeenCalledWith(null, true);
    });

    it('should accept a YAML file by mimetype (application/x-yaml)', () => {
      const cb = vi.fn();
      fileFilter(
        {},
        { originalname: 'data.yaml', mimetype: 'application/x-yaml' },
        cb,
      );
      expect(cb).toHaveBeenCalledWith(null, true);
    });

    it('should accept a YAML file by mimetype (text/yaml)', () => {
      const cb = vi.fn();
      fileFilter({}, { originalname: 'data.yml', mimetype: 'text/yaml' }, cb);
      expect(cb).toHaveBeenCalledWith(null, true);
    });

    it('should accept a YAML file by mimetype (text/x-yaml)', () => {
      const cb = vi.fn();
      fileFilter({}, { originalname: 'data.yml', mimetype: 'text/x-yaml' }, cb);
      expect(cb).toHaveBeenCalledWith(null, true);
    });

    it('should accept a YAML file by mimetype (application/yaml)', () => {
      const cb = vi.fn();
      fileFilter(
        {},
        { originalname: 'data.yaml', mimetype: 'application/yaml' },
        cb,
      );
      expect(cb).toHaveBeenCalledWith(null, true);
    });

    it('should accept a .json file even with octet-stream mimetype', () => {
      const cb = vi.fn();
      fileFilter(
        {},
        { originalname: 'data.json', mimetype: 'application/octet-stream' },
        cb,
      );
      expect(cb).toHaveBeenCalledWith(null, true);
    });

    it('should accept a .yaml file even with octet-stream mimetype', () => {
      const cb = vi.fn();
      fileFilter(
        {},
        { originalname: 'config.yaml', mimetype: 'application/octet-stream' },
        cb,
      );
      expect(cb).toHaveBeenCalledWith(null, true);
    });

    it('should accept a .yml file even with octet-stream mimetype', () => {
      const cb = vi.fn();
      fileFilter(
        {},
        { originalname: 'config.yml', mimetype: 'application/octet-stream' },
        cb,
      );
      expect(cb).toHaveBeenCalledWith(null, true);
    });

    it('should reject a file with disallowed mimetype and extension', () => {
      const cb = vi.fn();
      fileFilter({}, { originalname: 'image.png', mimetype: 'image/png' }, cb);
      expect(cb).toHaveBeenCalledWith(expect.any(BadRequestException), false);
    });

    it('should reject a .txt file with text/plain mimetype', () => {
      const cb = vi.fn();
      fileFilter(
        {},
        { originalname: 'readme.txt', mimetype: 'text/plain' },
        cb,
      );
      expect(cb).toHaveBeenCalledWith(expect.any(BadRequestException), false);
    });

    it('should reject a .csv file', () => {
      const cb = vi.fn();
      fileFilter({}, { originalname: 'data.csv', mimetype: 'text/csv' }, cb);
      expect(cb).toHaveBeenCalledWith(expect.any(BadRequestException), false);
    });

    it('should say "Only JSON and YAML files are allowed" in rejection error message', () => {
      const cb = vi.fn();
      fileFilter(
        {},
        { originalname: 'file.xml', mimetype: 'application/xml' },
        cb,
      );
      const error = cb.mock.calls[0][0] as BadRequestException;
      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.message).toBe('Only JSON and YAML files are allowed');
    });
  });

  /* ================================================================ */
  /*  uploadFiles fileFilter (JSON only)                               */
  /* ================================================================ */
  describe('uploadFiles fileFilter', () => {
    let fileFilter: (req: any, file: any, cb: any) => void;

    beforeEach(() => {
      const extracted = getFileFilterFromMethodMetadata(
        OrdersController.prototype,
        'uploadFiles',
      );
      if (!extracted) {
        throw new Error(
          'Could not extract fileFilter from uploadFiles interceptor metadata',
        );
      }
      fileFilter = extracted;
    });

    it('should accept a JSON file', () => {
      const cb = vi.fn();
      fileFilter(
        {},
        { originalname: 'ns.json', mimetype: 'application/json' },
        cb,
      );
      expect(cb).toHaveBeenCalledWith(null, true);
    });

    it('should reject a YAML file', () => {
      const cb = vi.fn();
      fileFilter(
        {},
        { originalname: 'data.yaml', mimetype: 'application/x-yaml' },
        cb,
      );
      expect(cb).toHaveBeenCalledWith(expect.any(BadRequestException), false);
    });

    it('should reject a file with non-JSON mimetype', () => {
      const cb = vi.fn();
      fileFilter({}, { originalname: 'image.png', mimetype: 'image/png' }, cb);
      expect(cb).toHaveBeenCalledWith(expect.any(BadRequestException), false);
    });

    it('should say "Only JSON files are allowed" in rejection error message', () => {
      const cb = vi.fn();
      fileFilter(
        {},
        { originalname: 'file.xml', mimetype: 'application/xml' },
        cb,
      );
      const error = cb.mock.calls[0][0] as BadRequestException;
      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.message).toBe('Only JSON files are allowed');
    });
  });
});
