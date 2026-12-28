import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ResendService } from '../../src/resend/resend.service';

const mockSend = vi.fn();
vi.mock('resend', () => ({
  Resend: vi.fn().mockImplementation(() => ({
    emails: { send: mockSend },
  })),
}));

vi.mock('node:fs/promises', () => ({
  default: { readFile: vi.fn().mockResolvedValue('<p>Hello {{name}}</p>') },
}));

vi.mock('handlebars', () => ({
  default: {
    compile: vi
      .fn()
      .mockReturnValue(vi.fn().mockReturnValue('<html>compiled</html>')),
  },
}));

describe('ResendService', () => {
  let service: ResendService;
  let mockConfigService: {
    get: ReturnType<typeof vi.fn>;
    getOrThrow: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    mockConfigService = {
      get: vi.fn(),
      getOrThrow: vi.fn((key: string) => {
        const config: Record<string, string> = {
          'resend.apiKey': 're_xxx',
          'resend.fromEmail': 'noreply@test.com',
          'resend.fromName': 'LocalePack Test',
        };
        const val = config[key];
        if (!val) throw new Error(`Missing: ${key}`);
        return val;
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ResendService,
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    module.useLogger(false);
    service = module.get<ResendService>(ResendService);
  });

  describe('should be defined', () => {
    it('should be defined', () => {
      expect(service).toBeDefined();
    });
  });

  describe('sendMail', () => {
    it('should send email with html content directly', async () => {
      mockSend.mockResolvedValue({ data: { id: '1' }, error: null });

      await service.sendMail({
        to: 'u@test.com',
        subject: 'Test',
        html: '<p>Hello</p>',
      });

      expect(mockSend).toHaveBeenCalledWith(
        expect.objectContaining({
          from: 'LocalePack Test <noreply@test.com>',
          to: 'u@test.com',
          subject: 'Test',
          html: '<p>Hello</p>',
        }),
      );
    });

    it('should compile Handlebars template when templatePath and context provided', async () => {
      const fs = await import('node:fs/promises');
      (fs.default.readFile as ReturnType<typeof vi.fn>).mockResolvedValue(
        '<p>{{name}}</p>',
      );
      mockSend.mockResolvedValue({ data: { id: '1' }, error: null });

      await service.sendMail({
        to: 'u@test.com',
        subject: 'Test',
        templatePath: '/templates/test.hbs',
        context: { name: 'World' },
      });

      expect(fs.default.readFile).toHaveBeenCalledWith(
        '/templates/test.hbs',
        'utf-8',
      );
      expect(mockSend).toHaveBeenCalledWith(
        expect.objectContaining({
          html: '<html>compiled</html>',
        }),
      );
    });

    it('should read template file from disk', async () => {
      const fs = await import('node:fs/promises');
      mockSend.mockResolvedValue({ data: { id: '1' }, error: null });

      await service.sendMail({
        to: 'u@test.com',
        subject: 'Test',
        templatePath: '/path/to/template.hbs',
        context: {},
      });

      expect(fs.default.readFile).toHaveBeenCalledWith(
        '/path/to/template.hbs',
        'utf-8',
      );
    });

    it('should use compiled HTML from Handlebars, not raw html option', async () => {
      mockSend.mockResolvedValue({ data: { id: '1' }, error: null });

      await service.sendMail({
        to: 'u@test.com',
        subject: 'Test',
        html: '<p>ignored</p>',
        templatePath: '/tpl.hbs',
        context: { x: 1 },
      });

      expect(mockSend).toHaveBeenCalledWith(
        expect.objectContaining({
          html: '<html>compiled</html>',
        }),
      );
    });

    it('should construct from field as "fromName <fromEmail>"', async () => {
      mockSend.mockResolvedValue({ data: { id: '1' }, error: null });

      await service.sendMail({
        to: 'u@test.com',
        subject: 'Test',
        html: '<p>Hi</p>',
      });

      expect(mockSend).toHaveBeenCalledWith(
        expect.objectContaining({
          from: 'LocalePack Test <noreply@test.com>',
        }),
      );
    });

    it('should use "No Subject" as fallback subject', async () => {
      mockSend.mockResolvedValue({ data: { id: '1' }, error: null });

      await service.sendMail({
        to: 'u@test.com',
        html: '<p>Hi</p>',
      });

      expect(mockSend).toHaveBeenCalledWith(
        expect.objectContaining({
          subject: 'No Subject',
        }),
      );
    });

    it('should throw when Resend API returns error', async () => {
      mockSend.mockResolvedValue({
        data: null,
        error: { message: 'Invalid API key' },
      });

      await expect(
        service.sendMail({
          to: 'u@test.com',
          subject: 'Test',
          html: '<p>Hi</p>',
        }),
      ).rejects.toThrow();
    });

    it('should throw when Resend API call fails', async () => {
      mockSend.mockRejectedValue(new Error('Network error'));

      await expect(
        service.sendMail({
          to: 'u@test.com',
          subject: 'Test',
          html: '<p>Hi</p>',
        }),
      ).rejects.toThrow('Network error');
    });

    it('should include both html and text when both provided', async () => {
      mockSend.mockResolvedValue({ data: { id: '1' }, error: null });

      await service.sendMail({
        to: 'u@test.com',
        subject: 'Test',
        html: '<p>Hi</p>',
        text: 'Hi',
      });

      expect(mockSend).toHaveBeenCalledWith(
        expect.objectContaining({
          html: '<p>Hi</p>',
          text: 'Hi',
        }),
      );
    });
  });
});
