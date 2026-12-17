import { MigrationInterface, QueryRunner } from 'typeorm'

export class AddEmployeeInitialPasswordStatus1797498204967 implements MigrationInterface {
  name = 'AddEmployeeInitialPasswordStatus1797498204967'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "employees" ADD "has_changed_initial_password" boolean NOT NULL DEFAULT false`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "employees" DROP COLUMN "has_changed_initial_password"`)
  }
}
