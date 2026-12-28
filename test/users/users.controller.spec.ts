import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { UsersController } from '../../src/users/users.controller';
import { UsersService } from '../../src/users/users.service';

describe('UsersController', () => {
  let controller: UsersController;
  let mockUsersService: {
    create: ReturnType<typeof vi.fn>;
    findManyWithPagination: ReturnType<typeof vi.fn>;
    findById: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
    updateSubscription: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    mockUsersService = {
      create: vi.fn(),
      findManyWithPagination: vi.fn().mockResolvedValue([]),
      findById: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
      updateSubscription: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [{ provide: UsersService, useValue: mockUsersService }],
    }).compile();

    controller = module.get<UsersController>(UsersController);
  });

  describe('create', () => {
    it('should delegate to usersService.create', async () => {
      const dto = { email: 'test@example.com' };
      const user = { id: 1, email: 'test@example.com' };
      mockUsersService.create.mockResolvedValue(user);

      const result = await controller.create(dto as any);

      expect(result).toBe(user);
      expect(mockUsersService.create).toHaveBeenCalledWith(dto);
    });
  });

  describe('findAll', () => {
    it('should cap limit at 50 when query exceeds it', async () => {
      await controller.findAll({ limit: 100 } as any);

      expect(mockUsersService.findManyWithPagination).toHaveBeenCalledWith(
        expect.objectContaining({
          paginationOptions: { page: 1, limit: 50 },
        }),
      );
    });

    it('should default page to 1 and limit to 10', async () => {
      await controller.findAll({} as any);

      expect(mockUsersService.findManyWithPagination).toHaveBeenCalledWith(
        expect.objectContaining({
          paginationOptions: { page: 1, limit: 10 },
        }),
      );
    });

    it('should pass through valid page and limit', async () => {
      await controller.findAll({ page: 3, limit: 25 } as any);

      expect(mockUsersService.findManyWithPagination).toHaveBeenCalledWith(
        expect.objectContaining({
          paginationOptions: { page: 3, limit: 25 },
        }),
      );
    });

    it('should pass filter and sort options', async () => {
      const query = {
        page: 1,
        limit: 10,
        filters: { email: 'test' },
        sort: [{ orderBy: 'createdAt', order: 'ASC' }],
      };
      await controller.findAll(query as any);

      expect(mockUsersService.findManyWithPagination).toHaveBeenCalledWith({
        filterOptions: { email: 'test' },
        sortOptions: [{ orderBy: 'createdAt', order: 'ASC' }],
        paginationOptions: { page: 1, limit: 10 },
      });
    });
  });

  describe('findOne', () => {
    it('should delegate to usersService.findById', async () => {
      const user = { id: 1, email: 'test@test.com' };
      mockUsersService.findById.mockResolvedValue(user);

      const result = await controller.findOne(1);

      expect(result).toBe(user);
      expect(mockUsersService.findById).toHaveBeenCalledWith(1);
    });
  });

  describe('update', () => {
    it('should delegate to usersService.update', async () => {
      const dto = { email: 'updated@test.com' };
      const user = { id: 1, email: 'updated@test.com' };
      mockUsersService.update.mockResolvedValue(user);

      const result = await controller.update(1, dto as any);

      expect(result).toBe(user);
      expect(mockUsersService.update).toHaveBeenCalledWith(1, dto);
    });
  });

  describe('remove', () => {
    it('should delegate to usersService.remove', async () => {
      mockUsersService.remove.mockResolvedValue(undefined);

      await controller.remove(1);

      expect(mockUsersService.remove).toHaveBeenCalledWith(1);
    });
  });

  describe('updateSubscription', () => {
    it('should delegate to usersService.updateSubscription', async () => {
      const dto = { stripeCustomerId: 'cus_abc' };
      const user = { id: 1, stripeCustomerId: 'cus_abc' };
      mockUsersService.updateSubscription.mockResolvedValue(user);

      const result = await controller.updateSubscription(1, dto as any);

      expect(result).toBe(user);
      expect(mockUsersService.updateSubscription).toHaveBeenCalledWith(1, dto);
    });
  });
});
