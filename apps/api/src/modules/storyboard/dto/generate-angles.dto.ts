import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsNotEmpty, IsString } from 'class-validator';

export class GenerateAnglesDto {
  @ApiProperty({
    example: ['OVER_THE_SHOULDER', 'CLOSE_UP', 'INSERT_DETAIL'],
    description: 'Target coverage camera angles to generate maintaining the 180-degree rule',
  })
  @IsArray()
  @IsString({ each: true })
  @IsNotEmpty({ message: 'At least one target angle required' })
  angles: string[];
}
