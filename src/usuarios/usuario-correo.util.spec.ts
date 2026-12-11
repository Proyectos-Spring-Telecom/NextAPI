import { ForbiddenException } from '@nestjs/common';
import { assertPuedeCambiarCorreo, htmlAvisoCambioCorreo } from './usuario-correo.util';

describe('cambio de correo de usuario', () => {
  it('solo SA, Dev y Admin', () => {
    for (const r of [1, 2, 3]) expect(() => assertPuedeCambiarCorreo(r)).not.toThrow();
    for (const r of [4, 5, 6, 7, 9]) expect(() => assertPuedeCambiarCorreo(r)).toThrow(ForbiddenException);
  });

  it('el aviso escapa el HTML', () => {
    const html = htmlAvisoCambioCorreo('<b>x</b>', 'a@x.com', 'b@x.com', false);
    expect(html).not.toContain('<b>x</b>');
    expect(html).toContain('b@x.com');
  });
});
