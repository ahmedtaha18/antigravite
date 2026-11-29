import { PartialType } from '@nestjs/swagger';
import { CreatePropDto } from './create-prop.dto';

export class UpdatePropDto extends PartialType(CreatePropDto) {}
