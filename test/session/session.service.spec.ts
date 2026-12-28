import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { SessionService } from '../../src/session/session.service';
import { SessionRepository } from '../../src/session/infrastructure/persistence/session.repository';
import { Session } from '../../src/session/domain/session';

describe('SessionService', () => {
  let service: SessionService;
  let mockSessionRepository: {
    findById: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    deleteById: ReturnType<typeof vi.fn>;
    deleteByUserId: ReturnType<typeof vi.fn>;
    deleteByUserIdWithExclude: ReturnType<typeof vi.fn>;
  };

  const mockSession: Session = {
    id: 1,
    user: { id: 1, email: 'test@test.com' } as Session['user'],
    hash: 'test-hash',
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
    deletedAt: new Date('2025-01-01'),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    mockSessionRepository = {
      findById: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      deleteById: vi.fn(),
      deleteByUserId: vi.fn(),
      deleteByUserIdWithExclude: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SessionService,
        { provide: SessionRepository, useValue: mockSessionRepository },
      ],
    }).compile();

    module.useLogger(false);
    service = module.get<SessionService>(SessionService);
  });

  describe('should be defined', () => {
    it('should be defined', () => {
      expect(service).toBeDefined();
    });
  });

  describe('findById', () => {
    it('should delegate to repository and return session', async () => {
      mockSessionRepository.findById.mockResolvedValue(mockSession);

      const result = await service.findById(1);

      expect(result).toBe(mockSession);
      expect(mockSessionRepository.findById).toHaveBeenCalledWith(1);
    });

    it('should return null when session not found', async () => {
      mockSessionRepository.findById.mockResolvedValue(null);

      const result = await service.findById(999);

      expect(result).toBeNull();
      expect(mockSessionRepository.findById).toHaveBeenCalledWith(999);
    });
  });

  describe('create', () => {
    it('should delegate to repository with correct data', async () => {
      const createData = {
        user: { id: 1, email: 'test@test.com' } as Session['user'],
        hash: 'new-hash',
      };
      mockSessionRepository.create.mockResolvedValue(mockSession);

      const result = await service.create(createData);

      expect(result).toBe(mockSession);
      expect(mockSessionRepository.create).toHaveBeenCalledWith(createData);
    });
  });

  describe('update', () => {
    it('should delegate to repository with id and payload', async () => {
      const payload = { hash: 'updated-hash' };
      mockSessionRepository.update.mockResolvedValue({
        ...mockSession,
        hash: 'updated-hash',
      });

      const result = await service.update(1, payload);

      expect(result).toEqual({ ...mockSession, hash: 'updated-hash' });
      expect(mockSessionRepository.update).toHaveBeenCalledWith(1, payload);
    });

    it('should return null when session not found', async () => {
      mockSessionRepository.update.mockResolvedValue(null);

      const result = await service.update(999, { hash: 'x' });

      expect(result).toBeNull();
      expect(mockSessionRepository.update).toHaveBeenCalledWith(999, {
        hash: 'x',
      });
    });
  });

  describe('deleteById', () => {
    it('should delegate to repository', async () => {
      mockSessionRepository.deleteById.mockResolvedValue(undefined);

      await service.deleteById(1);

      expect(mockSessionRepository.deleteById).toHaveBeenCalledWith(1);
    });
  });

  describe('deleteByUserId', () => {
    it('should delegate to repository with conditions', async () => {
      const conditions = { userId: 1 };
      mockSessionRepository.deleteByUserId.mockResolvedValue(undefined);

      await service.deleteByUserId(conditions);

      expect(mockSessionRepository.deleteByUserId).toHaveBeenCalledWith(
        conditions,
      );
    });
  });

  describe('deleteByUserIdWithExclude', () => {
    it('should delegate to repository with userId and excludeSessionId', async () => {
      const conditions = { userId: 1, excludeSessionId: 5 };
      mockSessionRepository.deleteByUserIdWithExclude.mockResolvedValue(
        undefined,
      );

      await service.deleteByUserIdWithExclude(conditions);

      expect(
        mockSessionRepository.deleteByUserIdWithExclude,
      ).toHaveBeenCalledWith(conditions);
    });
  });
});
