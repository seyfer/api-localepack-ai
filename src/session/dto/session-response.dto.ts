import { ApiProperty } from '@nestjs/swagger';

export class SessionResponseDto {
  @ApiProperty({
    description: 'JWT token for the session',
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
  })
  token: string;

  @ApiProperty({
    description: 'UUID of the order this session is scoped to',
    example: 'b1a7c8e2-3f4d-11ee-be56-0242ac120002',
  })
  orderUUID: string;

  @ApiProperty({
    description: 'When the token expires (ISO 8601)',
    example: '2026-02-08T12:00:00.000Z',
  })
  expiresAt: string;
}
