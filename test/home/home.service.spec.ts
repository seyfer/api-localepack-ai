import { beforeEach, describe, it, expect, vi } from 'vitest';
import { HomeService } from '../../src/home/home.service';

describe('HomeService', () => {
  let service: HomeService;

  const mockConfigService = {
    get: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    service = new HomeService(mockConfigService as any);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('appInfo', () => {
    it('should return an object with the app name from config', () => {
      mockConfigService.get.mockReturnValue('LocalePack AI');

      const result = service.appInfo();

      expect(result).toEqual({ name: 'LocalePack AI' });
      expect(mockConfigService.get).toHaveBeenCalledWith('app.name', {
        infer: true,
      });
    });

    it('should return undefined name when config returns undefined', () => {
      mockConfigService.get.mockReturnValue(undefined);

      const result = service.appInfo();

      expect(result).toEqual({ name: undefined });
    });
  });
});
