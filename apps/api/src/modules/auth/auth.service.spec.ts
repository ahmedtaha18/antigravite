import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException, UnauthorizedException, ForbiddenException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { AuthService } from './auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { RolesGuard } from './guards/roles.guard';
import { UserRole } from '@prisma/client';
import * as argon2 from 'argon2';

describe('AuthService & RBAC', () => {
  let authService: AuthService;
  let rolesGuard: RolesGuard;
  let reflector: Reflector;

  const mockUser = {
    id: 'user-uuid-1',
    email: 'director@cinecraft.studio',
    fullName: 'Christopher Nolan',
    role: UserRole.DIRECTOR,
    passwordHash: '',
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const mockPrismaService = {
    user: {
      findUnique: jest.fn(),
      create: jest.fn(),
    },
  };

  const redisStore = new Map<string, string>();
  const mockRedisService = {
    set: jest.fn(async (key: string, val: string) => {
      redisStore.set(key, val);
    }),
    get: jest.fn(async (key: string) => redisStore.get(key) || null),
    del: jest.fn(async (key: string) => {
      redisStore.delete(key);
    }),
  };

  const mockJwtService = {
    signAsync: jest.fn(async (payload: any) => `mock_token_${payload.sub}_${payload.jti || 'access'}`),
    verifyAsync: jest.fn(async (token: string) => {
      if (token.includes('valid') || token.includes('user-uuid-1')) {
        return { sub: 'user-uuid-1', jti: 'test-jti-123' };
      }
      throw new Error('Invalid token');
    }),
    decode: jest.fn((token: string) => ({ sub: 'user-uuid-1', jti: 'test-jti-123' })),
  };

  const mockConfigService = {
    get: jest.fn((key: string, defaultVal: string) => defaultVal),
  };

  beforeAll(async () => {
    mockUser.passwordHash = await argon2.hash('Secret123!', { type: argon2.argon2id });
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    redisStore.clear();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        RolesGuard,
        Reflector,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: RedisService, useValue: mockRedisService },
        { provide: JwtService, useValue: mockJwtService },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    authService = module.get<AuthService>(AuthService);
    rolesGuard = module.get<RolesGuard>(RolesGuard);
    reflector = module.get<Reflector>(Reflector);
  });

  describe('Register', () => {
    it('should successfully register a user and hash password with Argon2', async () => {
      mockPrismaService.user.findUnique.mockResolvedValue(null);
      mockPrismaService.user.create.mockResolvedValue({
        id: 'new-user-id',
        email: 'editor@cinecraft.studio',
        fullName: 'Lee Smith',
        role: UserRole.EDITOR,
        createdAt: new Date(),
      });

      const result = await authService.register({
        email: 'editor@cinecraft.studio',
        password: 'Password123!',
        fullName: 'Lee Smith',
        role: UserRole.EDITOR,
      });

      expect(result.user.email).toBe('editor@cinecraft.studio');
      expect(result.tokens.accessToken).toBeDefined();
      expect(result.tokens.refreshToken).toBeDefined();
      expect(mockRedisService.set).toHaveBeenCalled();
    });

    it('should throw ConflictException if email is already taken', async () => {
      mockPrismaService.user.findUnique.mockResolvedValue(mockUser);

      await expect(
        authService.register({
          email: 'director@cinecraft.studio',
          password: 'Password123!',
          fullName: 'Duplicate Director',
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('Login', () => {
    it('should authenticate user with valid credentials', async () => {
      mockPrismaService.user.findUnique.mockResolvedValue(mockUser);

      const result = await authService.login({
        email: 'director@cinecraft.studio',
        password: 'Secret123!',
      });

      expect(result.user.id).toBe(mockUser.id);
      expect(result.tokens.accessToken).toBeDefined();
      expect(result.tokens.refreshToken).toBeDefined();
    });

    it('should reject login with invalid password', async () => {
      mockPrismaService.user.findUnique.mockResolvedValue(mockUser);

      await expect(
        authService.login({
          email: 'director@cinecraft.studio',
          password: 'WrongPassword!',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('Refresh Token Rotation & Revocation', () => {
    it('should rotate valid refresh token and revoke old token from Redis', async () => {
      redisStore.set('refresh_token:user-uuid-1:test-jti-123', '1');
      mockPrismaService.user.findUnique.mockResolvedValue(mockUser);

      const result = await authService.refresh('valid_token_123');

      expect(result.tokens.accessToken).toBeDefined();
      expect(result.tokens.refreshToken).toBeDefined();
      expect(mockRedisService.del).toHaveBeenCalledWith('refresh_token:user-uuid-1:test-jti-123');
    });

    it('should throw UnauthorizedException if refresh token is not found in Redis (revoked)', async () => {
      mockJwtService.verifyAsync.mockResolvedValueOnce({ sub: 'user-uuid-1', jti: 'revoked-jti' });
      await expect(authService.refresh('valid_token_revoked')).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('RBAC RolesGuard', () => {
    it('should grant access when user role satisfies required roles', () => {
      jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue([UserRole.DIRECTOR, UserRole.ADMIN]);
      const mockContext: any = {
        getHandler: () => {},
        getClass: () => {},
        switchToHttp: () => ({
          getRequest: () => ({ user: { role: UserRole.DIRECTOR } }),
        }),
      };

      expect(rolesGuard.canActivate(mockContext)).toBe(true);
    });

    it('should forbid access when user role does not satisfy required roles', () => {
      jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue([UserRole.DIRECTOR]);
      const mockContext: any = {
        getHandler: () => {},
        getClass: () => {},
        switchToHttp: () => ({
          getRequest: () => ({ user: { role: UserRole.VIEWER } }),
        }),
      };

      expect(() => rolesGuard.canActivate(mockContext)).toThrow(ForbiddenException);
    });
  });
});
