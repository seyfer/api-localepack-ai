import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { UnprocessableEntityException } from '@nestjs/common';
import { UsersService } from '../../src/users/users.service';
import { UserRepository } from '../../src/users/infrastructure/persistence/user.repository';

describe('UsersService', () => {
  let service: UsersService;
  let mockUserRepository: {
    create: ReturnType<typeof vi.fn>;
    findByEmail: ReturnType<typeof vi.fn>;
    findById: ReturnType<typeof vi.fn>;
    findByIds: ReturnType<typeof vi.fn>;
    findManyWithPagination: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
    findByStripeCustomerId: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    mockUserRepository = {
      create: vi.fn(),
      findByEmail: vi.fn(),
      findById: vi.fn(),
      findByIds: vi.fn(),
      findManyWithPagination: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
      findByStripeCustomerId: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: UserRepository, useValue: mockUserRepository },
      ],
    }).compile();

    module.useLogger(false);
    service = module.get<UsersService>(UsersService);
  });

  describe('should be defined', () => {
    it('should be defined', () => {
      expect(service).toBeDefined();
    });
  });

  describe('create', () => {
    it('should create user when email is unique', async () => {
      mockUserRepository.findByEmail.mockResolvedValue(null);
      mockUserRepository.create.mockResolvedValue({
        id: 1,
        email: 'new@test.com',
        stripeCustomerId: null,
      });

      const result = await service.create({
        email: 'new@test.com',
        stripeCustomerId: undefined,
      });

      expect(result.email).toBe('new@test.com');
      expect(mockUserRepository.create).toHaveBeenCalledWith({
        email: 'new@test.com',
        stripeCustomerId: undefined,
      });
    });

    it('should throw UnprocessableEntityException when email already exists', async () => {
      mockUserRepository.findByEmail.mockResolvedValue({
        id: 1,
        email: 'existing@test.com',
      });

      await expect(
        service.create({ email: 'existing@test.com' }),
      ).rejects.toThrow(UnprocessableEntityException);
      expect(mockUserRepository.create).not.toHaveBeenCalled();
    });

    it('should pass email and stripeCustomerId to repository', async () => {
      mockUserRepository.findByEmail.mockResolvedValue(null);
      mockUserRepository.create.mockResolvedValue({
        id: 1,
        email: 'u@test.com',
        stripeCustomerId: 'cus_123',
      });

      await service.create({
        email: 'u@test.com',
        stripeCustomerId: 'cus_123',
      });

      expect(mockUserRepository.create).toHaveBeenCalledWith({
        email: 'u@test.com',
        stripeCustomerId: 'cus_123',
      });
    });
  });

  describe('update', () => {
    it('should update user when email is unique', async () => {
      mockUserRepository.findByEmail.mockResolvedValue(null);
      mockUserRepository.update.mockResolvedValue({
        id: 1,
        email: 'updated@test.com',
      });

      const result = await service.update(1, { email: 'updated@test.com' });

      expect(result?.email).toBe('updated@test.com');
    });

    it('should throw when updating to an email owned by another user', async () => {
      mockUserRepository.findByEmail.mockResolvedValue({
        id: 2,
        email: 'other@test.com',
      });

      await expect(
        service.update(1, { email: 'other@test.com' }),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('should allow keeping the same email (own email)', async () => {
      mockUserRepository.findByEmail.mockResolvedValue({
        id: 1,
        email: 'same@test.com',
      });
      mockUserRepository.update.mockResolvedValue({
        id: 1,
        email: 'same@test.com',
      });

      const result = await service.update(1, { email: 'same@test.com' });

      expect(result?.email).toBe('same@test.com');
    });

    it('should skip email uniqueness check when email is not being updated', async () => {
      mockUserRepository.update.mockResolvedValue({
        id: 1,
        email: 'existing@test.com',
        stripeCustomerId: 'cus_new',
      });

      await service.update(1, { stripeCustomerId: 'cus_new' });

      expect(mockUserRepository.findByEmail).not.toHaveBeenCalled();
      expect(mockUserRepository.update).toHaveBeenCalledWith(1, {
        email: undefined,
        stripeCustomerId: 'cus_new',
      });
    });
  });

  describe('createOrFindByEmail', () => {
    it('should return existing user if email found', async () => {
      const existing = { id: 5, email: 'existing@test.com' };
      mockUserRepository.findByEmail.mockResolvedValue(existing);

      const result = await service.createOrFindByEmail('existing@test.com');

      expect(result).toBe(existing);
      expect(mockUserRepository.create).not.toHaveBeenCalled();
    });

    it('should create new user with just email if not found', async () => {
      mockUserRepository.findByEmail.mockResolvedValue(null);
      mockUserRepository.create.mockResolvedValue({
        id: 10,
        email: 'new@test.com',
      });

      const result = await service.createOrFindByEmail('new@test.com');

      expect(result.email).toBe('new@test.com');
      expect(mockUserRepository.create).toHaveBeenCalledWith({
        email: 'new@test.com',
      });
    });
  });

  describe('findById / findByIds / findByEmail', () => {
    it('should delegate to repository for findById', async () => {
      mockUserRepository.findById.mockResolvedValue({
        id: 1,
        email: 'u@test.com',
      });

      await service.findById(1);

      expect(mockUserRepository.findById).toHaveBeenCalledWith(1);
    });

    it('should delegate to repository for findByIds', async () => {
      mockUserRepository.findByIds.mockResolvedValue([]);

      await service.findByIds([1, 2]);

      expect(mockUserRepository.findByIds).toHaveBeenCalledWith([1, 2]);
    });

    it('should delegate to repository for findByEmail', async () => {
      mockUserRepository.findByEmail.mockResolvedValue(null);

      await service.findByEmail('u@test.com');

      expect(mockUserRepository.findByEmail).toHaveBeenCalledWith('u@test.com');
    });
  });

  describe('remove', () => {
    it('should delegate to repository for remove', async () => {
      mockUserRepository.remove.mockResolvedValue(undefined);

      await service.remove(1);

      expect(mockUserRepository.remove).toHaveBeenCalledWith(1);
    });
  });

  describe('updateSubscription', () => {
    it('should delegate to repository with stripeCustomerId', async () => {
      mockUserRepository.update.mockResolvedValue({
        id: 1,
        email: 'u@test.com',
        stripeCustomerId: 'cus_abc',
      });

      const result = await service.updateSubscription(1, {
        stripeCustomerId: 'cus_abc',
      });

      expect(result?.stripeCustomerId).toBe('cus_abc');
      expect(mockUserRepository.update).toHaveBeenCalledWith(1, {
        stripeCustomerId: 'cus_abc',
      });
    });
  });

  describe('findByStripeCustomerId', () => {
    it('should delegate to repository', async () => {
      const user = { id: 1, email: 'u@test.com', stripeCustomerId: 'cus_x' };
      mockUserRepository.findByStripeCustomerId.mockResolvedValue(user);

      const result = await service.findByStripeCustomerId('cus_x');

      expect(result).toBe(user);
      expect(mockUserRepository.findByStripeCustomerId).toHaveBeenCalledWith(
        'cus_x',
      );
    });

    it('should return null when not found', async () => {
      mockUserRepository.findByStripeCustomerId.mockResolvedValue(null);

      const result = await service.findByStripeCustomerId('cus_unknown');

      expect(result).toBeNull();
    });
  });

  describe('findManyWithPagination', () => {
    it('should delegate to repository with filter and pagination options', async () => {
      mockUserRepository.findManyWithPagination.mockResolvedValue([]);

      await service.findManyWithPagination({
        filterOptions: { email: 'test@test.com' } as any,
        sortOptions: null,
        paginationOptions: { page: 1, limit: 10 },
      });

      expect(mockUserRepository.findManyWithPagination).toHaveBeenCalledWith({
        filterOptions: { email: 'test@test.com' },
        sortOptions: null,
        paginationOptions: { page: 1, limit: 10 },
      });
    });
  });
});
