import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
// Ant Design 只管组件自己的样式；这份重置样式统一浏览器的默认样式（例如去掉 body 默认的 8px 外边距）
import 'antd/dist/reset.css'
import App from '@/App.tsx'
import { checkLoginVersion, restoreSession } from '@/auth/session.ts'
import { versionKey } from '@/auth/cookie.ts'

// 同源标签页共用 Cookie，另一页换人、改密或退出后及时卸载旧表单。
window.addEventListener('storage', (event) => {
  if (event.key === versionKey) checkLoginVersion()
})
// 在路由决定是否跳到登录页之前恢复一次，保留直接打开的详情页地址。
void restoreSession()
createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
)
