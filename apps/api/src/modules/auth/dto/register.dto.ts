import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsOptional, IsString, MinLength, IsEnum } from 'class-validator';
import { UserRole } from '@prisma/client';

export class RegisterDto {
  @ApiProperty({ example: 'director@cinecraft.studio', description: 'User email address' })
  @IsEmail({}, { message: 'Must be a valid email address' })
  email: string;

  @ApiProperty({ example: 'CineCraftSecure123!', description: 'Strong user password (min 8 characters)' })
  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  password: string;

  @ApiProperty({ example: 'Christopher Nolan', description: 'Full legal or display name' })
  @IsString()
  @IsNotEmpty({ message: 'Full name is required' })
  fullName: string;

  @ApiPropertyOptional({ enum: UserRole, default: UserRole.DIRECTOR, description: 'Initial user role' })
  @IsOptional()
  @IsEnum(UserRole, { message: 'Role must be DIRECTOR, EDITOR, or VIEWER' })
  role?: UserRole;
}
