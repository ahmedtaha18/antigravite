export class PassportModule {
  static register(options?: any) {
    return { module: PassportModule };
  }
}

export function AuthGuard(type?: string) {
  return class MockAuthGuard {
    canActivate() {
      return true;
    }
  };
}

export function PassportStrategy(StrategyClass?: any, name?: string) {
  return class MockPassportStrategy {
    constructor(...args: any[]) {}
    validate(...args: any[]): any {
      return true;
    }
  };
}
