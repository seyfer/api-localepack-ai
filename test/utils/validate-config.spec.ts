import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { IsString, IsNumber, IsOptional } from 'class-validator';
import validateConfig from '../../src/utils/validate-config';

class TestConfig {
  @IsString()
  name!: string;

  @IsNumber()
  port!: number;

  @IsOptional()
  @IsString()
  optional?: string;
}

describe('validateConfig', () => {
  it('should return validated config when all required fields are present', () => {
    const result = validateConfig({ name: 'app', port: 3000 }, TestConfig);

    expect(result).toBeInstanceOf(TestConfig);
    expect(result.name).toBe('app');
    expect(result.port).toBe(3000);
  });

  it('should implicitly convert string numbers to numbers', () => {
    const result = validateConfig({ name: 'app', port: '8080' }, TestConfig);

    expect(result.port).toBe(8080);
  });

  it('should throw when required field is missing', () => {
    expect(() => validateConfig({ name: 'app' }, TestConfig)).toThrow();
  });

  it('should throw when all required fields are missing', () => {
    expect(() => validateConfig({}, TestConfig)).toThrow();
  });

  it('should accept optional fields', () => {
    const result = validateConfig(
      { name: 'app', port: 3000, optional: 'yes' },
      TestConfig,
    );

    expect(result.optional).toBe('yes');
  });

  it('should not throw when optional field is omitted', () => {
    const result = validateConfig({ name: 'app', port: 3000 }, TestConfig);

    expect(result.optional).toBeUndefined();
  });
});
