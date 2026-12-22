import type { MigrationInterface, QueryRunner } from 'typeorm'

// 将本次迁移的初始授权固定在这里，后续修改权限清单不会影响旧库升级或回滚。
const departmentPermissions = [
  { code: 'department:read', name: '查询部门', isCore: true, isRequired: true },
  { code: 'department:create', name: '新增部门', isCore: false, isRequired: false },
  { code: 'department:update', name: '修改部门名称', isCore: false, isRequired: false },
  { code: 'department:set_manager', name: '设置部门主管', isCore: true, isRequired: true },
]

export class AddDepartmentManagerAndPermissions1797948623377 implements MigrationInterface {
  name = 'AddDepartmentManagerAndPermissions1797948623377'

  public async up(queryRunner: QueryRunner): Promise<void> {
    const [admin] = await queryRunner.manager.query<{ id: string }[]>(
      "SELECT id FROM roles WHERE code = 'ADMIN' AND enabled = true",
    )
    if (!admin) throw new Error('ADMIN 角色不存在或已停用，无法初始化部门权限')

    // 存量部门的主管先留空。遇到重名由唯一约束中止迁移，保留原始数据。
    await queryRunner.query(`
      ALTER TABLE departments
        ADD COLUMN manager_id uuid,
        ADD CONSTRAINT uq_departments_name UNIQUE (name),
        ADD CONSTRAINT uq_departments_manager_id UNIQUE (manager_id),
        ADD CONSTRAINT fk_departments_manager FOREIGN KEY (manager_id)
          REFERENCES employees (id) ON DELETE SET NULL
    `)

    for (const permission of departmentPermissions) {
      const [created] = await queryRunner.manager.query<{ id: string }[]>(
        `INSERT INTO permissions (id, code, name, is_core)
         VALUES (uuidv7(), $1, $2, $3) RETURNING id`,
        [permission.code, permission.name, permission.isCore],
      )
      await queryRunner.query(
        'INSERT INTO role_permissions (role_id, permission_id, is_required) VALUES ($1, $2, $3)',
        [admin.id, created.id, permission.isRequired],
      )
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // 先解除对这四项权限的引用，保留其他权限、角色和员工的角色分配。
    const codes = departmentPermissions.map((permission) => permission.code)
    await queryRunner.query(
      `DELETE FROM role_permissions
       WHERE permission_id IN (SELECT id FROM permissions WHERE code = ANY($1))`,
      [codes],
    )
    await queryRunner.query('DELETE FROM permissions WHERE code = ANY($1)', [codes])
    await queryRunner.query(`
      ALTER TABLE departments
        DROP CONSTRAINT fk_departments_manager,
        DROP CONSTRAINT uq_departments_manager_id,
        DROP CONSTRAINT uq_departments_name,
        DROP COLUMN manager_id
    `)
  }
}
