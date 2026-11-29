import { Injectable, UnauthorizedException, ConflictException, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { UserRole } from '@prisma/client';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface AuthResponse {
  user: {
    id: string;
    email: string;
    fullName: string;
    role: UserRole;
    createdAt: Date;
  };
  tokens: TokenPair;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
  ) {}

  async register(dto: RegisterDto): Promise<AuthResponse> {
    const normalizedEmail = dto.email.toLowerCase().trim();

    const existing = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
    });
    if (existing) {
      throw new ConflictException('An account with this email address already exists');
    }

    const passwordHash = await argon2.hash(dto.password, {
      type: argon2.argon2id,
      memoryCost: 2 ** 16,
      timeCost: 3,
    });

    const user = await this.prisma.user.create({
      data: {
        email: normalizedEmail,
        passwordHash,
        fullName: dto.fullName.trim(),
        role: dto.role || UserRole.DIRECTOR,
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        createdAt: true,
      },
    });

    this.logger.log(`✓ User registered: ${user.email} (${user.role})`);
    const tokens = await this.generateTokens(user);

    return { user, tokens };
  }

  async login(dto: LoginDto): Promise<AuthResponse> {
    const normalizedEmail = dto.email.toLowerCase().trim();

    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const isValid = await argon2.verify(user.passwordHash, dto.password);
    if (!isValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const safeUser = {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      createdAt: user.createdAt,
    };

    const tokens = await this.generateTokens(safeUser);
    return { user: safeUser, tokens };
  }

  async refresh(refreshToken: string): Promise<AuthResponse> {
    const refreshSecret = this.config.get<string>(
      'JWT_REFRESH_SECRET',
      'super_secret_jwt_refresh_key_change_in_production',
    );

    let payload: { sub: string; jti: string };
    try {
      payload = await this.jwtService.verifyAsync(refreshToken, {
        secret: refreshSecret,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    const redisKey = `refresh_token:${payload.sub}:${payload.jti}`;
    const tokenExists = await this.redis.get(redisKey);

    if (!tokenExists) {
      throw new UnauthorizedException('Refresh token is invalid or has been revoked');
    }

    // Single-use token rotation: revoke used token
    await this.redis.del(redisKey);

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        createdAt: true,
      },
    });

    if (!user) {
      throw new UnauthorizedException('User no longer exists');
    }

    const tokens = await this.generateTokens(user);
    return { user, tokens };
  }

  async logout(userId: string, refreshToken?: string): Promise<{ message: string }> {
    if (refreshToken) {
      try {
        const payload = this.jwtService.decode(refreshToken) as { jti?: string };
        if (payload?.jti) {
          await this.redis.del(`refresh_token:${userId}:${payload.jti}`);
        }
      } catch {
        // Continue even if decode fails
      }
    }
    return { message: 'Logged out successfully' };
  }

  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            projects: true,
            characters: true,
            locations: true,
            props: true,
          },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    return user;
  }

  private async generateTokens(user: { id: string; email: string; role: string }): Promise<TokenPair> {
    const jwtSecret = this.config.get<string>(
      'JWT_SECRET',
      'super_secret_jwt_access_key_change_in_production',
    );
    const refreshSecret = this.config.get<string>(
      'JWT_REFRESH_SECRET',
      'super_secret_jwt_refresh_key_change_in_production',
    );

    const jti = randomUUID();

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(
        { sub: user.id, email: user.email, role: user.role },
        { secret: jwtSecret, expiresIn: '15m' },
      ),
      this.jwtService.signAsync(
        { sub: user.id, jti },
        { secret: refreshSecret, expiresIn: '7d' },
      ),
    ]);

    // Store refresh token in Redis with 7 days TTL (in seconds)
    const SEVEN_DAYS_SECONDS = 7 * 24 * 60 * 60;
    await this.redis.set(`refresh_token:${user.id}:${jti}`, '1', SEVEN_DAYS_SECONDS);

    return {
      accessToken,
      refreshToken,
      expiresIn: 900, // 15 minutes
    };
  }
}
