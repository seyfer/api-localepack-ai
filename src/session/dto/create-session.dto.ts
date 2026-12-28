import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class CreateSessionDto {
  @ApiProperty({
    description: 'UUID of the order to create session for',
    example: 'b1a7c8e2-3f4d-11ee-be56-0242ac120002',
  })
  @IsUUID()
  orderUUID: string;
}
