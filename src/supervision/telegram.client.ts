import { Logger } from '@nestjs/common';

/**
 * Bot API de Telegram por HTTPS. Nunca lanza ni registra el token: un aviso
 * perdido no debe frenar nada de NextAPI. Respeta el 429 (retry_after).
 */
export class TelegramClient {
  private readonly logger = new Logger('SupervisionTelegram');
  private cola: Promise<void> = Promise.resolve();

  constructor(
    private readonly token: string,
    private readonly chatId: string,
  ) {}

  get configurado(): boolean {
    return /^\d+:[\w-]{30,}$/.test(this.token) && /^-?\d+$/.test(this.chatId);
  }

  get chat(): string {
    return this.chatId;
  }

  /** Mensajes en orden, uno a la vez (evita el límite de 20/min por grupo en ráfagas). */
  enviar(html: string): Promise<boolean> {
    let ok = false;
    this.cola = this.cola.then(async () => {
      ok = await this.enviarAhora(html);
    });
    return this.cola.then(() => ok);
  }

  private async enviarAhora(html: string, intento = 0): Promise<boolean> {
    if (!this.configurado) return false;
    try {
      const r = await this.llamar('sendMessage', {
        chat_id: this.chatId,
        text: html.slice(0, 4000),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      });
      if (r.ok) return true;
      const espera = Number(r.parameters?.retry_after);
      if (r.error_code === 429 && Number.isFinite(espera) && intento < 3) {
        await new Promise((res) => setTimeout(res, (espera + 1) * 1000));
        return this.enviarAhora(html, intento + 1);
      }
      this.logger.warn(`Telegram rechazó el mensaje: ${r.error_code ?? ''} ${r.description ?? ''}`);
      return false;
    } catch (e) {
      this.logger.warn(`No se pudo enviar a Telegram: ${(e as Error)?.message}`);
      return false;
    }
  }

  /** Menú de «/» del grupo (solo en este chat). Nunca lanza. */
  async registrarComandos(comandos: Array<{ command: string; description: string }>): Promise<boolean> {
    if (!this.configurado) return false;
    try {
      const r = await this.llamar('setMyCommands', { commands: comandos, scope: { type: 'chat', chat_id: Number(this.chatId) } });
      if (!r.ok) this.logger.warn(`Telegram rechazó el menú de comandos: ${r.error_code ?? ''} ${r.description ?? ''}`);
      return r.ok;
    } catch (e) {
      this.logger.warn(`No se pudo registrar el menú de comandos: ${(e as Error)?.message}`);
      return false;
    }
  }

  /** Long polling de comandos. */
  async actualizaciones(offset: number, timeoutS = 50): Promise<TelegramUpdate[]> {
    try {
      const r = await this.llamar('getUpdates', { offset, timeout: timeoutS, allowed_updates: ['message'] }, (timeoutS + 10) * 1000);
      return r.ok && Array.isArray(r.result) ? (r.result as TelegramUpdate[]) : [];
    } catch (e) {
      this.logger.debug(`getUpdates: ${(e as Error)?.message}`);
      await new Promise((res) => setTimeout(res, 5000));
      return [];
    }
  }

  private async llamar(metodo: string, cuerpo: Record<string, unknown>, timeoutMs = 15_000): Promise<TelegramRespuesta> {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`https://api.telegram.org/bot${this.token}/${metodo}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(cuerpo),
        signal: ctrl.signal,
      });
      return (await res.json()) as TelegramRespuesta;
    } finally {
      clearTimeout(t);
    }
  }
}

interface TelegramRespuesta {
  ok: boolean;
  result?: unknown;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
}

export interface TelegramUpdate {
  update_id: number;
  message?: { chat?: { id?: number }; text?: string; from?: { first_name?: string; last_name?: string; username?: string } };
}
