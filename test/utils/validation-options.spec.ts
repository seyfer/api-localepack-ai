import { describe, it, expect } from 'vitest';
import {
  HttpStatus,
  UnprocessableEntityException,
  ValidationError,
} from '@nestjs/common';
import validationOptions from '../../src/utils/validation-options';

describe('validationOptions', () => {
  it('should have transform enabled', () => {
    expect(validationOptions.transform).toBe(true);
  });

  it('should have whitelist enabled', () => {
    expect(validationOptions.whitelist).toBe(true);
  });

  it('should have forbidNonWhitelisted enabled', () => {
    expect(validationOptions.forbidNonWhitelisted).toBe(true);
  });

  it('should set errorHttpStatusCode to UNPROCESSABLE_ENTITY', () => {
    expect(validationOptions.errorHttpStatusCode).toBe(
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  });

  describe('exceptionFactory', () => {
    it('should throw UnprocessableEntityException', () => {
      const errors: ValidationError[] = [
        {
          property: 'email',
          constraints: { isEmail: 'email must be a valid email' },
          children: [],
        },
      ];

      expect(() => {
        throw validationOptions.exceptionFactory!(errors);
      }).toThrow(UnprocessableEntityException);
    });

    it('should format flat constraint errors', () => {
      const errors: ValidationError[] = [
        {
          property: 'email',
          constraints: {
            isEmail: 'email must be a valid email',
            isNotEmpty: 'email should not be empty',
          },
          children: [],
        },
      ];

      const exception = validationOptions.exceptionFactory!(
        errors,
      ) as UnprocessableEntityException;
      const response = exception.getResponse() as Record<string, unknown>;

      expect(response.status).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
      expect(response.errors).toEqual({
        email: 'email must be a valid email, email should not be empty',
      });
    });

    it('should format multiple property errors', () => {
      const errors: ValidationError[] = [
        {
          property: 'name',
          constraints: { isString: 'name must be a string' },
          children: [],
        },
        {
          property: 'age',
          constraints: { isNumber: 'age must be a number' },
          children: [],
        },
      ];

      const exception = validationOptions.exceptionFactory!(
        errors,
      ) as UnprocessableEntityException;
      const response = exception.getResponse() as Record<string, unknown>;

      expect(response.errors).toEqual({
        name: 'name must be a string',
        age: 'age must be a number',
      });
    });

    it('should handle nested children errors recursively', () => {
      const errors: ValidationError[] = [
        {
          property: 'address',
          constraints: {},
          children: [
            {
              property: 'street',
              constraints: { isString: 'street must be a string' },
              children: [],
            },
          ],
        },
      ];

      const exception = validationOptions.exceptionFactory!(
        errors,
      ) as UnprocessableEntityException;
      const response = exception.getResponse() as Record<string, unknown>;

      expect(response.errors).toEqual({
        address: {
          street: 'street must be a string',
        },
      });
    });

    it('should handle errors with no constraints and no children', () => {
      const errors: ValidationError[] = [
        {
          property: 'field',
          children: [],
        },
      ];

      const exception = validationOptions.exceptionFactory!(
        errors,
      ) as UnprocessableEntityException;
      const response = exception.getResponse() as Record<string, unknown>;

      expect(response.errors).toEqual({
        field: '',
      });
    });
  });
});
