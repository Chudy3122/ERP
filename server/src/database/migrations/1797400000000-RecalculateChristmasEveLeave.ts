import { MigrationInterface, QueryRunner } from 'typeorm';
import { christmasEveCorrectedDays } from '../../utils/christmasEveLeaveFix';

/**
 * Wigilia (24.12) is a public holiday since 2025, but the server only learned it later, so leave requests
 * covering 24.12.2025 / 24.12.2026 deducted that day from the leave pool. Recount those requests.
 *
 * Only requests whose stored day count equals the old automatic count are changed; manually adjusted ones
 * are logged and left as they are. Every change is kept in `leave_christmas_eve_fix` so `down` can restore it.
 */
export class RecalculateChristmasEveLeave1797400000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "leave_christmas_eve_fix" (
        "leave_request_id" uuid PRIMARY KEY,
        "old_total_days" double precision NOT NULL,
        "new_total_days" double precision NOT NULL,
        "fixed_at" timestamptz NOT NULL DEFAULT now()
      )
    `);

    const rows: Array<{
      id: string; user_name: string; leave_type: string; status: string;
      start_date: string; end_date: string; total_days: number;
    }> = await queryRunner.query(`
      SELECT lr.id, CONCAT(u.first_name, ' ', u.last_name) AS user_name, lr.leave_type::text AS leave_type,
             lr.status::text AS status, lr.start_date::text AS start_date, lr.end_date::text AS end_date,
             lr.total_days
        FROM leave_requests lr
        JOIN users u ON u.id = lr.user_id
       WHERE (lr.start_date <= '2025-12-24'::date AND lr.end_date >= '2025-12-24'::date)
          OR (lr.start_date <= '2026-12-24'::date AND lr.end_date >= '2026-12-24'::date)
    `);

    let fixed = 0;
    for (const row of rows) {
      const corrected = christmasEveCorrectedDays(row);
      const label = `${row.user_name} ${row.leave_type}/${row.status} ${row.start_date}..${row.end_date}`;
      if (corrected === null) {
        console.log(`[Wigilia] bez zmian: ${label}, zapisane dni = ${row.total_days}`);
        continue;
      }
      await queryRunner.query(
        `INSERT INTO "leave_christmas_eve_fix" ("leave_request_id", "old_total_days", "new_total_days")
         VALUES ($1::uuid, $2::double precision, $3::double precision)
         ON CONFLICT ("leave_request_id") DO NOTHING`,
        [row.id, Number(row.total_days), corrected]
      );
      await queryRunner.query(
        `UPDATE leave_requests SET total_days = $2::double precision WHERE id = $1::uuid`,
        [row.id, corrected]
      );
      fixed++;
      console.log(`[Wigilia] przeliczono: ${label}, ${row.total_days} -> ${corrected} dni`);
    }
    console.log(`[Wigilia] wnioski obejmujące Wigilię: ${rows.length}, przeliczone: ${fixed}`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE leave_requests lr
         SET total_days = f.old_total_days
        FROM "leave_christmas_eve_fix" f
       WHERE f.leave_request_id = lr.id
    `);
    await queryRunner.query(`DROP TABLE IF EXISTS "leave_christmas_eve_fix"`);
  }
}
