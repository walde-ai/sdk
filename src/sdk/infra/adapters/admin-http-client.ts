import { TokenProvider } from '../../domain/ports/in/token-provider';
import { toAdminHttpError } from './admin-http-error';
import { CoreHttpRequestHandler, FetchImplementation } from './http-request-handler';

/**
 * HTTP client for making authenticated admin API requests with read/write operations
 */
export class AdminHttpClient {
  private readonly requestHandler: CoreHttpRequestHandler;

  constructor(
    baseUrl: string,
    private readonly tokenProvider: TokenProvider,
    fetchImpl?: FetchImplementation
  ) {
    this.requestHandler = new CoreHttpRequestHandler(baseUrl, fetchImpl);
  }

  async get(path: string, customHeaders?: Record<string, string>): Promise<any> {
    return this.request('GET', path, undefined, customHeaders);
  }

  async post(path: string, body?: any, customHeaders?: Record<string, string>): Promise<any> {
    return this.request('POST', path, body, customHeaders);
  }

  async put(path: string, body?: any, customHeaders?: Record<string, string>): Promise<any> {
    return this.request('PUT', path, body, customHeaders);
  }

  async delete(path: string, customHeaders?: Record<string, string>): Promise<any> {
    return this.request('DELETE', path, undefined, customHeaders);
  }

  private async request(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: any, customHeaders?: Record<string, string>): Promise<any> {
    const idToken = await this.tokenProvider.getIdToken();
    
    const headers = {
      'Authorization': `Bearer ${idToken}`,
      ...customHeaders
    };

    try {
      switch (method) {
        case 'GET':
          return await this.requestHandler.get(path, headers);
        case 'POST':
          return await this.requestHandler.post(path, body, headers);
        case 'PUT':
          return await this.requestHandler.put(path, body, headers);
        case 'DELETE':
          return await this.requestHandler.delete(path, headers);
      }
    } catch (error) {
      throw toAdminHttpError(error, path);
    }
  }
}
