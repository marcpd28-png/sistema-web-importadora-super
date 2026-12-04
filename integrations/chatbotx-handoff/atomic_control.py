"""Atomic assignment using a separately scoped ChatbotX database connection."""
import os

class AtomicControl:
    def __init__(self, dsn, workspace_id):
        if not dsn or not str(workspace_id).isdigit():
            raise ValueError('Atomic control connection/workspace is not configured')
        self.dsn, self.workspace_id = dsn, str(workspace_id)

    @classmethod
    def from_env(cls):
        return cls(os.environ.get('CHATBOTX_CONTROL_DATABASE_URL',''),os.environ.get('CHATBOTX_CONTROL_WORKSPACE_ID',''))

    def assign(self, conversation_id, target):
        import psycopg
        # Invoker rights, explicit workspace boundary, no printed DSN or query payload.
        with psycopg.connect(self.dsn,connect_timeout=5) as connection:
            connection.execute("SET LOCAL statement_timeout='10s'")
            return connection.execute('SELECT super_assign_if_unassigned(%s,%s,%s)',(self.workspace_id,conversation_id,target)).fetchone()[0]
