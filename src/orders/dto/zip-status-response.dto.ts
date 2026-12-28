import { ApiProperty } from '@nestjs/swagger';

export class ZipStatusResponseDto {
  @ApiProperty()
  isZipReady: boolean;
}
