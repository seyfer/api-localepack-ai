export enum OrderStatus {
  CREATED = 'CREATED', // File uploaded, waiting for payment
  IN_PROCESS = 'IN_PROCESS', // Payment received, translation in progress
  COMPLETED = 'COMPLETED', // All translations done, ZIP ready
  FAILED = 'FAILED', // Processing failed
  REFUNDED = 'REFUNDED', // Payment refunded
  CANCELED = 'CANCELED', // Order canceled by admin
}
