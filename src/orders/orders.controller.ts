import {
  Controller,
  Post,
  Body,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  UploadedFiles,
  Request,
  BadRequestException,
  Get,
  Param,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiTags,
  ApiOperation,
  ApiConsumes,
  ApiBody,
  ApiBearerAuth,
  ApiResponse,
} from '@nestjs/swagger';
import { OrdersService } from './services/orders.service';
import { OrderJwtGuard } from '../auth/guards/order-jwt.guard';
import { AdminOrdersService } from './services/admin-orders.service';
import { UploadFileDto } from './dto/upload-file.dto';
import { FileUploadResponseDto } from './dto/file-upload-response.dto';
import { CheckoutRequestDto } from './dto/checkout-request.dto';
import { CheckoutResponseDto } from './dto/checkout-response.dto';
import { TranslationsStatusResponseDto } from './dto/translations-status-response.dto';
import { ZipStatusResponseDto } from './dto/zip-status-response.dto';
import { DownloadResponseDto } from './dto/download-response.dto';

@ApiTags('Orders')
@Controller({ path: 'orders', version: '1' })
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly adminOrdersService: AdminOrdersService,
  ) {}

  @Post('upload')
  @UseGuards(OrderJwtGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
      fileFilter: (req, file, cb) => {
        const allowedMimeTypes = [
          'application/json',
          'application/x-yaml',
          'text/yaml',
          'text/x-yaml',
          'application/yaml',
        ];
        const allowedExtensions = ['.json', '.yaml', '.yml'];
        const ext = file.originalname
          .toLowerCase()
          .substring(file.originalname.lastIndexOf('.'));

        if (
          !allowedMimeTypes.includes(file.mimetype) &&
          !allowedExtensions.includes(ext)
        ) {
          return cb(
            new BadRequestException('Only JSON and YAML files are allowed'),
            false,
          );
        }
        cb(null, true);
      },
    }),
  )
  @ApiOperation({ summary: 'Upload messages.json file for translation' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'Chrome extension messages.json file',
        },
        orderUUID: {
          type: 'string',
          format: 'uuid',
          description: 'UUID of the order',
        },
        extensionName: {
          type: 'string',
          description: 'Name of the Chrome extension (optional)',
        },
      },
      required: ['file', 'orderUUID'],
    },
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'File uploaded and validated successfully',
    type: FileUploadResponseDto,
  })
  async uploadFile(
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: UploadFileDto,
    @Request() req: { orderUUID: string },
  ): Promise<FileUploadResponseDto> {
    if (!file) {
      throw new BadRequestException('FILE_REQUIRED');
    }

    const orderUUID = req.orderUUID;
    return this.ordersService.processFileUpload(
      orderUUID,
      file,
      dto.extensionName,
      dto.formatType,
    );
  }

  @Post('upload-files')
  @UseGuards(OrderJwtGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FilesInterceptor('files', 50, {
      limits: { fileSize: 50 * 1024 * 1024 },
      fileFilter: (req, file, cb) => {
        if (file.mimetype !== 'application/json') {
          return cb(
            new BadRequestException('Only JSON files are allowed'),
            false,
          );
        }
        cb(null, true);
      },
    }),
  )
  @ApiOperation({
    summary: 'Upload multiple namespace JSON files for i18next translation',
  })
  @ApiConsumes('multipart/form-data')
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Files uploaded, merged, and validated successfully',
    type: FileUploadResponseDto,
  })
  async uploadFiles(
    @UploadedFiles() files: Express.Multer.File[],
    @Body() dto: UploadFileDto,
    @Request() req: { orderUUID: string },
  ): Promise<FileUploadResponseDto> {
    if (!files || files.length === 0) {
      throw new BadRequestException('FILE_REQUIRED');
    }

    const orderUUID = req.orderUUID;
    return this.ordersService.processMultiFileUpload(
      orderUUID,
      files,
      dto.extensionName,
      dto.formatType,
    );
  }

  @Get(':uuid')
  @UseGuards(OrderJwtGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get order by UUID' })
  async getOrder(@Param('uuid') uuid: string) {
    const order = await this.ordersService.getOrderWithFileInfo(uuid);
    if (!order) {
      throw new BadRequestException('ORDER_NOT_FOUND');
    }
    return order;
  }

  @Post('checkout')
  @UseGuards(OrderJwtGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Create Stripe checkout session',
    description:
      'Validates price, creates/finds user by email, and creates Stripe checkout session',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Checkout session created successfully',
    type: CheckoutResponseDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description:
      'Order not found, file not uploaded, invalid languages, or price mismatch',
  })
  async checkout(
    @Body() dto: CheckoutRequestDto,
  ): Promise<CheckoutResponseDto> {
    return this.ordersService.checkout(dto);
  }

  @Get(':uuid/translations-status')
  @UseGuards(OrderJwtGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get per-language translations status' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Translations status retrieved successfully',
    type: TranslationsStatusResponseDto,
  })
  async getTranslationsStatus(
    @Param('uuid') uuid: string,
  ): Promise<TranslationsStatusResponseDto> {
    return this.ordersService.getTranslationsStatus(uuid);
  }

  @Get(':uuid/zip-status')
  @UseGuards(OrderJwtGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Check if ZIP is ready for download' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'ZIP status retrieved successfully',
    type: ZipStatusResponseDto,
  })
  async getZipStatus(
    @Param('uuid') uuid: string,
  ): Promise<ZipStatusResponseDto> {
    return this.ordersService.getZipStatus(uuid);
  }

  @Get(':uuid/download')
  @UseGuards(OrderJwtGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get signed download URL for ZIP' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Download URL generated successfully',
    type: DownloadResponseDto,
  })
  async getDownloadUrl(
    @Param('uuid') uuid: string,
  ): Promise<DownloadResponseDto> {
    return this.ordersService.getDownloadUrl(uuid);
  }

  @Post(':uuid/retry')
  @UseGuards(OrderJwtGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Retry a failed order',
    description: 'Re-queues a FAILED order for processing.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Order re-queued successfully',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description:
      'Order is not in FAILED status, has no payment, or was already downloaded',
  })
  async retryOrder(@Param('uuid') uuid: string) {
    const order = await this.ordersService.findByUuid(uuid);
    if (order?.downloadedAt) {
      throw new BadRequestException('ORDER_RETRY_AFTER_DOWNLOAD');
    }
    return this.adminOrdersService.retryFailedOrder(uuid);
  }
}
