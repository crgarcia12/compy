# Security Policy

## Reporting Security Issues

If you discover a security vulnerability in this project, please report it immediately by:
- **DO NOT** open a public GitHub issue
- Email the maintainer directly (if available)
- Or use GitHub's private security advisory feature

## Secret and Credential Management

### Rules for Contributors

1. **NEVER commit secrets to Git**
   - No API keys, passwords, client secrets, connection strings, or tokens
   - No private keys, certificates, or SSH keys
   - No `.env` files (except `.env.example` templates with placeholder values)

2. **Use environment variables for all sensitive configuration**
   - Store credentials in `.env` files (which are gitignored)
   - Use Azure Key Vault for production credentials
   - Use Managed Identity instead of service principals when possible

3. **Before committing, verify no secrets are included**
   ```bash
   # This repository has git-secrets installed. It will automatically
   # scan your commits, but you can also run it manually:
   git secrets --scan
   
   # Scan staged files before commit:
   git diff --cached --name-only | xargs git secrets --scan
   
   # Scan entire history (useful after pulling changes):
   git secrets --scan-history
   ```

4. **If you accidentally commit a secret**
   - Rotate the secret IMMEDIATELY (assume it's compromised)
   - Notify the maintainer/security team immediately
   - Do NOT just delete the secret in a new commit - it remains in Git history
   - The security team will coordinate history rewriting if needed

### Allowed Patterns

✅ **Safe to commit**:
- Configuration templates (`.env.example` with placeholder values)
- Public Azure resource IDs (subscription IDs, tenant IDs if public)
- Non-sensitive endpoint URLs
- Example values clearly marked as fake/demo

❌ **NEVER commit**:
- Azure service principal client secrets
- API keys or access tokens
- Database passwords or connection strings
- Private keys (`.pem`, `.key`, `.p12`, `.pfx`)
- SSH private keys
- Any credential that provides access to resources

### Development Workflow

#### Local Development
1. Copy `.env.example` to `.env`
2. Fill in real credentials (from Azure Key Vault or team shared secret store)
3. **Never commit `.env`** - it's already in `.gitignore`

#### Docker Development
- Use Docker secrets or `docker-compose` secret mounts
- **NEVER** put credentials in Dockerfile ENV statements
- Use build args for non-sensitive config only

#### Kubernetes/Azure Deployment
- Use Kubernetes Secrets or External Secrets Operator
- Use Azure Managed Identity to eliminate secrets entirely
- For service principals, inject via environment variables at runtime

### Secret Detection Tools

This repository has `git-secrets` pre-commit hooks installed. The hooks will:
- Block commits containing AWS keys, GCP tokens, Azure secrets, etc.
- Scan commit messages for secrets
- Prevent secrets from being pushed to remote

**Custom patterns registered**:
- `AZURE.*CLIENT_SECRET.*=.*[A-Za-z0-9~._-]{34,}` (Azure client secrets)
- `client_secret.*[=:].*[A-Za-z0-9~._-]{34,}` (Generic client secrets)
- `[A-Za-z0-9]{8}~[A-Za-z0-9~._-]{34}` (Azure secret value format)
- AWS patterns (via `--register-aws`)

### Credential Rotation Policy

- **Immediate rotation required** if:
  - Secret is committed to Git (even if removed later)
  - Secret is shared via insecure channel (email, chat, etc.)
  - Secret is suspected to be compromised
  - Team member with access to secret leaves organization

- **Regular rotation schedule**:
  - Production secrets: Quarterly minimum
  - Development secrets: Annually or on suspicion

### Azure-Specific Guidance

#### Service Principals
- **Prefer Managed Identity** over service principals for Azure-hosted workloads
  - Container Apps, AKS, VMs, Functions can all use managed identity
  - No secrets to manage or rotate
  
- **If using service principals**:
  - Store client secrets in Azure Key Vault
  - Use `@azure/identity` library with `ClientSecretCredential` or `EnvironmentCredential`
  - Scope permissions minimally (principle of least privilege)
  - Set expiration dates on credentials (90 days recommended)

#### Key Vault Integration
```javascript
// ✅ GOOD: Load from Key Vault at runtime
const { DefaultAzureCredential } = require('@azure/identity');
const { SecretClient } = require('@azure/keyvault-secrets');

const credential = new DefaultAzureCredential();
const client = new SecretClient(process.env.KEY_VAULT_URL, credential);
const secret = await client.getSecret('azure-ai-foundry-secret');
```

```javascript
// ❌ BAD: Hardcoded in code
const clientSecret = 'AO88Q~EEqrjVFjatDyzR028OkH~X7TlEfzOk4b2g';
```

### What to Do If Secrets Are Leaked

1. **Rotate immediately** - Assume the secret is compromised
   ```bash
   # For Azure service principals:
   az ad sp credential reset --id <client-id>
   ```

2. **Notify the security team** - Document the incident

3. **Audit access logs** - Check for unauthorized usage
   - Azure Portal → Azure Monitor → Activity Logs
   - Check AI Foundry usage logs for anomalous token consumption

4. **Remove from Git history** - Coordinate with maintainer
   - Requires `git filter-repo` or BFG Repo-Cleaner
   - Force-push required (coordinate with all contributors)
   - Update all local clones

5. **Update secrets management** - Prevent recurrence
   - Move to Key Vault or Managed Identity
   - Add additional git-secrets patterns
   - Review and update `.gitignore`

## Security Best Practices

### General Guidelines
- Keep dependencies up to date (`npm audit`, `npm update`)
- Use HTTPS for all external communications
- Validate and sanitize all user inputs
- Follow principle of least privilege for all credentials
- Enable logging and monitoring for security events

### Code Review Checklist
Before approving PRs, verify:
- [ ] No hardcoded secrets or credentials
- [ ] Environment variables used for all sensitive config
- [ ] New dependencies are from trusted sources
- [ ] No SQL injection or XSS vulnerabilities
- [ ] Error messages don't leak sensitive information
- [ ] Logging doesn't include credentials or PII

## Compliance

This project follows:
- Azure security best practices
- OWASP Top 10 security guidelines
- CIS Docker Benchmark (for containerized deployments)

## Additional Resources

- [Azure Security Best Practices](https://learn.microsoft.com/en-us/azure/security/fundamentals/best-practices-and-patterns)
- [Azure Key Vault Documentation](https://learn.microsoft.com/en-us/azure/key-vault/)
- [Azure Managed Identity Documentation](https://learn.microsoft.com/en-us/azure/active-directory/managed-identities-azure-resources/)
- [git-secrets Documentation](https://github.com/awslabs/git-secrets)
- [OWASP Top 10](https://owasp.org/www-project-top-ten/)

---

**Last Updated**: 2026-05-08  
**Policy Version**: 1.0
