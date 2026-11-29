import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { UserRole } from '@prisma/client';

export class UpdateMemberRoleDto {
  @ApiProperty({ enum: UserRole, description: 'Updated role within project' })
  @IsEnum(UserRole, { message: 'Role must be DIRECTOR, EDITOR, or VIEWER' })
  role: UserRole;
}
