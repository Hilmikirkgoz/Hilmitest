// Kullanıcıya olduğu gibi gösterilebilecek (Türkçe, çözüm öneren) hata türü.
export class RouteError extends Error {
  constructor(message, code = 'route') {
    super(message);
    this.name = 'RouteError';
    this.code = code;
  }
}
