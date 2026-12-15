import { Request, Response } from 'express';
import { BossCalendarService } from '../services/boss-calendar.service';

class BossCalendarController {
  private service = new BossCalendarService();

  async getHistory(req: Request, res: Response): Promise<void> {
    const page = Number(req.query.page ?? 1);
    const pageSize = Number(req.query.pageSize ?? 10);
    const search = req.query.search ?? '';
    if (!Number.isSafeInteger(page) || page < 1 || ![10, 30, 50].includes(pageSize)
      || typeof search !== 'string' || search.length > 200) {
      res.status(400).json({ message: 'Nieprawidłowe parametry historii zmian' });
      return;
    }
    try {
      res.json(await this.service.getHistory(page, pageSize, search.trim()));
    } catch {
      res.status(500).json({ message: 'Nie udało się pobrać historii zmian' });
    }
  }

  async getByRange(req: Request, res: Response): Promise<void> {
    try {
      const { from, to } = req.query as { from: string; to: string };
      if (!from || !to) {
        res.status(400).json({ message: 'Parametry from i to są wymagane' });
        return;
      }
      const entries = await this.service.getByDateRange(from, to);
      res.json(entries);
    } catch (error) {
      res.status(500).json({ message: 'Błąd podczas pobierania kalendarza' });
    }
  }

  async create(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user!.userId;
      const entry = await this.service.create({ ...req.body, created_by: userId });
      // Notify participants about the new meeting (don't fail creation if this errors)
      this.service.notifyParticipants(entry, userId, 'new').catch(() => undefined);
      res.status(201).json(entry);
    } catch (error) {
      res.status(500).json({ message: 'Błąd podczas tworzenia wpisu' });
    }
  }

  async update(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user!.userId;
      const result = await this.service.update(req.params.id, { ...req.body, updated_by: userId });
      if (!result) {
        res.status(404).json({ message: 'Wpis nie znaleziony' });
        return;
      }
      // Notify participants about the change (don't fail the update if this errors)
      if (result.changed) {
        this.service.notifyParticipants(result.entry, userId, 'update').catch(() => undefined);
      }
      res.json(result.entry);
    } catch (error) {
      res.status(500).json({ message: 'Błąd podczas aktualizacji wpisu' });
    }
  }

  async setCompleted(req: Request, res: Response): Promise<void> {
    try {
      const completed = !!req.body.completed;
      const entry = await this.service.setCompleted(req.params.id, completed, req.user!.userId);
      if (!entry) {
        res.status(404).json({ message: 'Wpis nie znaleziony' });
        return;
      }
      res.json(entry);
    } catch (error) {
      res.status(500).json({ message: 'Błąd podczas oznaczania spotkania' });
    }
  }

  async delete(req: Request, res: Response): Promise<void> {
    try {
      const deleted = await this.service.delete(req.params.id, req.user!.userId);
      if (!deleted) {
        res.status(404).json({ message: 'Wpis nie znaleziony' });
        return;
      }
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ message: 'Błąd podczas usuwania wpisu' });
    }
  }
}

export default new BossCalendarController();
