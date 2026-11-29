export class JwtService {
  signAsync = jest.fn(async (payload: any, options?: any) => {
    return Buffer.from(JSON.stringify(payload)).toString('base64');
  });

  verifyAsync = jest.fn(async (token: string, options?: any) => {
    try {
      return JSON.parse(Buffer.from(token, 'base64').toString('utf8'));
    } catch {
      return { sub: token, jti: 'test-jti-123' };
    }
  });

  decode = jest.fn((token: string) => {
    try {
      return JSON.parse(Buffer.from(token, 'base64').toString('utf8'));
    } catch {
      return { sub: token, jti: 'test-jti-123' };
    }
  });
}

export class JwtModule {
  static registerAsync() {
    return { module: JwtModule, providers: [JwtService], exports: [JwtService] };
  }
  static register() {
    return { module: JwtModule, providers: [JwtService], exports: [JwtService] };
  }
}
