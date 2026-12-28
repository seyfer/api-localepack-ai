import { ApiProperty } from '@nestjs/swagger';

export class DownloadResponseDto {
  @ApiProperty()
  downloadUrl: string;

  @ApiProperty()
  expiresAt: string;

  @ApiProperty()
  fileName: string;

  @ApiProperty()
  fileSize: number;
}
