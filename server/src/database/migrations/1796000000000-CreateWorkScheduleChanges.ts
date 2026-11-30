import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateWorkScheduleChanges1796000000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "work_schedule_changes" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "effective_from" date NOT NULL,
      "previous_hours" double precision NOT NULL CHECK ("previous_hours" > 0 AND "previous_hours" <= 24),
      "hours_per_day" double precision NOT NULL CHECK ("hours_per_day" > 0 AND "hours_per_day" <= 24),
      "employment_fraction" varchar(10),
      "created_at" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "UQ_work_schedule_changes_user_date" UNIQUE ("user_id", "effective_from")
    )`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "work_schedule_changes"');
  }
}
