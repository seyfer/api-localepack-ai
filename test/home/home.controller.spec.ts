import { beforeEach, describe, it, expect, vi } from 'vitest';
import { HomeController } from '../../src/home/home.controller';
import { HomeService } from '../../src/home/home.service';

describe('HomeController', () => {
  let controller: HomeController;

  const mockHomeService = {
    appInfo: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    controller = new HomeController(mockHomeService as unknown as HomeService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('appInfo', () => {
    it('should delegate to HomeService.appInfo()', () => {
      const expected = { name: 'LocalePack AI' };
      mockHomeService.appInfo.mockReturnValue(expected);

      const result = controller.appInfo();

      expect(result).toEqual(expected);
      expect(mockHomeService.appInfo).toHaveBeenCalledOnce();
    });

    it('should return whatever HomeService returns', () => {
      mockHomeService.appInfo.mockReturnValue({ name: undefined });

      const result = controller.appInfo();

      expect(result).toEqual({ name: undefined });
    });
  });
});
