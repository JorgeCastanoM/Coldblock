import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { sectionsFromToken, usernameFromToken } from './sections.js'
import { STORAGE_KEY, login as loginRequest, setUnauthorizedHandler } from '../services/api.js'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem(STORAGE_KEY))

  const login = useCallback(async (username, password) => {
    const accessToken = await loginRequest(username, password)
    localStorage.setItem(STORAGE_KEY, accessToken)
    setToken(accessToken)
  }, [])

  const logout = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY)
    setToken(null)
  }, [])

  useEffect(() => {
    setUnauthorizedHandler(logout)
    return () => setUnauthorizedHandler(() => {})
  }, [logout])

  return (
    <AuthContext.Provider
      value={{
        token,
        username: usernameFromToken(token),
        isAuthenticated: Boolean(token),
        sections: sectionsFromToken(token),
        login,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
