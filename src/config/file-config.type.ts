export enum FileDriver {
  LOCAL = 'local',
  S3 = 's3',
  S3_PRESIGNED = 's3-presigned',
  SUPABASE_STORAGE = 'supabase-storage',
}

export type FileConfig = {
  driver: FileDriver;
  accessKeyId?: string;
  secretAccessKey?: string;
  awsDefaultS3Bucket?: string;
  awsS3Region?: string;
  awsS3BucketUserUpload?: string;
  awsS3BucketReadyPack?: string;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  // Secret key for server-side operations (new: sb_secret_... or legacy: service_role JWT)
  supabaseSecretKey?: string;
  /** @deprecated Use supabaseSecretKey instead */
  supabaseServiceRoleKey?: string;
  supabaseSignedUrlExpiresIn?: number;
  maxFileSize: number;
};
