import type { MigrationInterface, QueryRunner } from 'typeorm'

export class CreateRbacTables1797692419263 implements MigrationInterface {
  name = 'CreateRbacTables1797692419263'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "roles" (
        "id" uuid NOT NULL,
        "code" varchar NOT NULL,
        "name" varchar NOT NULL,
        "enabled" boolean NOT NULL DEFAULT true,
        CONSTRAINT "pk_roles" PRIMARY KEY ("id"),
        CONSTRAINT "uq_roles_code" UNIQUE ("code"),
        CONSTRAINT "uq_roles_name" UNIQUE ("name")
      )
    `)
    await queryRunner.query(`
      CREATE TABLE "permissions" (
        "id" uuid NOT NULL,
        "code" varchar NOT NULL,
        "name" varchar NOT NULL,
        "enabled" boolean NOT NULL DEFAULT true,
        "is_core" boolean NOT NULL DEFAULT false,
        CONSTRAINT "pk_permissions" PRIMARY KEY ("id"),
        CONSTRAINT "uq_permissions_code" UNIQUE ("code")
      )
    `)
    await queryRunner.query(`
      CREATE TABLE "employee_roles" (
        "employee_id" uuid NOT NULL,
        "role_id" uuid NOT NULL,
        CONSTRAINT "pk_employee_roles" PRIMARY KEY ("employee_id", "role_id"),
        CONSTRAINT "fk_employee_roles_employee" FOREIGN KEY ("employee_id") REFERENCES "employees" ("id"),
        CONSTRAINT "fk_employee_roles_role" FOREIGN KEY ("role_id") REFERENCES "roles" ("id")
      )
    `)
    await queryRunner.query(`
      CREATE TABLE "role_permissions" (
        "role_id" uuid NOT NULL,
        "permission_id" uuid NOT NULL,
        "is_required" boolean NOT NULL DEFAULT false,
        CONSTRAINT "pk_role_permissions" PRIMARY KEY ("role_id", "permission_id"),
        CONSTRAINT "fk_role_permissions_role" FOREIGN KEY ("role_id") REFERENCES "roles" ("id"),
        CONSTRAINT "fk_role_permissions_permission" FOREIGN KEY ("permission_id") REFERENCES "permissions" ("id")
      )
    `)

    // 正式环境不会运行演示 Seed，内置角色和授权必须随迁移一起生效。
    await queryRunner.query(`
      INSERT INTO roles (id, code, name) VALUES
        (uuidv7(), 'EMPLOYEE', '普通员工'),
        (uuidv7(), 'FINANCE', '财务'),
        (uuidv7(), 'ADMIN', '系统管理员')
    `)
    await queryRunner.query(`
      INSERT INTO permissions (id, code, name, is_core) VALUES
        (uuidv7(), 'expense_type:read',    '查询报销类型', true),
        (uuidv7(), 'expense_type:create',  '新增报销类型', false),
        (uuidv7(), 'expense_type:update',  '编辑报销类型', false),
        (uuidv7(), 'expense_type:disable', '停用报销类型', false),
        (uuidv7(), 'expense_type:enable',  '启用报销类型', false),
        (uuidv7(), 'role:assign',          '分配角色',     true)
    `)
    // is_required 只保护特定角色的授权，和权限本身能否停用分别维护。
    await queryRunner.query(`
      INSERT INTO role_permissions (role_id, permission_id, is_required)
      SELECT r.id, p.id, g.is_required
      FROM (VALUES
        ('EMPLOYEE', 'expense_type:read',    true),
        ('ADMIN',    'expense_type:create',  false),
        ('ADMIN',    'expense_type:update',  false),
        ('ADMIN',    'expense_type:disable', false),
        ('ADMIN',    'expense_type:enable',  false),
        ('ADMIN',    'role:assign',          true)
      ) AS g(role_code, permission_code, is_required)
      JOIN roles r ON r.code = g.role_code
      JOIN permissions p ON p.code = g.permission_code
    `)

    // 只补基础角色。首位管理员由初始化流程指定，不能按员工顺序或部门猜测。
    await queryRunner.query(`
      INSERT INTO employee_roles (employee_id, role_id)
      SELECT e.id, r.id
      FROM employees e CROSS JOIN roles r
      WHERE e.enabled AND r.code = 'EMPLOYEE'
      ON CONFLICT (employee_id, role_id) DO NOTHING
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "role_permissions"')
    await queryRunner.query('DROP TABLE "employee_roles"')
    await queryRunner.query('DROP TABLE "permissions"')
    await queryRunner.query('DROP TABLE "roles"')
  }
}
