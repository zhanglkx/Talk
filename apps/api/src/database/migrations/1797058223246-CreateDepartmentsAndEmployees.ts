import { MigrationInterface, QueryRunner } from 'typeorm'

export class CreateDepartmentsAndEmployees1797058223246 implements MigrationInterface {
  name = 'CreateDepartmentsAndEmployees1797058223246'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "departments" ("id" uuid NOT NULL, "name" character varying(100) NOT NULL, CONSTRAINT "pk_departments" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE TABLE "employees" ("id" uuid NOT NULL, "uid" character varying(100) NOT NULL, "password_hash" text NOT NULL, "user_name" character varying(100) NOT NULL, "enabled" boolean NOT NULL DEFAULT true, "department_id" uuid NOT NULL, CONSTRAINT "uq_employees_uid" UNIQUE ("uid"), CONSTRAINT "pk_employees" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `ALTER TABLE "employees" ADD CONSTRAINT "fk_employees_department" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "employees" DROP CONSTRAINT "fk_employees_department"`)
    await queryRunner.query(`DROP TABLE "employees"`)
    await queryRunner.query(`DROP TABLE "departments"`)
  }
}
