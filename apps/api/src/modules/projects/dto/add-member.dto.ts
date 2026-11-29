import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsEnum } from 'class-validator';
import { UserRole } from '@prisma/client';

export class AddMemberDto {
  @ApiProperty({ example: 'editor@cinecraft.studio', description: 'Email address of existing CineCraft user' })
  @IsEmail({}, { message: 'Valid email address required' })
  email: string;

  @ApiProperty({ enum: UserRole, default: UserRole.EDITOR, description: 'Role within project' })
  @IsEnum(UserRole, { message: 'Role must be DIRECTOR, EDITOR, or VIEWER' })
  role: UserRole;
}
