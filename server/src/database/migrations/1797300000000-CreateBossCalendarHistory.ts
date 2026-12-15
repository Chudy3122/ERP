import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateBossCalendarHistory1797300000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "boss_calendar_history" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "entry_id" uuid NOT NULL,
      "actor_id" uuid NOT NULL,
      "actor_name" varchar(255) NOT NULL,
      "action" varchar(20) NOT NULL CHECK ("action" IN ('created', 'updated', 'deleted', 'completed', 'reopened')),
      "before" jsonb,
      "after" jsonb,
      "created_at" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query('CREATE INDEX "IDX_boss_calendar_history_created" ON "boss_calendar_history" ("created_at" DESC, "id" DESC)');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "boss_calendar_history"');
  }
}
