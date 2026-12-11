-- CreateTable
CREATE TABLE "bot_library_entries" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT,
    "description" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bot_library_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "bot_library_entries_kind_chk" CHECK ("kind" IN ('link', 'reference')),
    CONSTRAINT "bot_library_entries_link_url_chk" CHECK ("kind" <> 'link' OR "url" IS NOT NULL)
);

-- CreateIndex
CREATE INDEX "bot_library_entries_spaceId_botId_createdAt_idx" ON "bot_library_entries"("spaceId", "botId", "createdAt");

-- AddForeignKey
ALTER TABLE "bot_library_entries" ADD CONSTRAINT "bot_library_entries_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bot_library_entries" ADD CONSTRAINT "bot_library_entries_botId_fkey" FOREIGN KEY ("botId") REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rakazo_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "bot_library_entries" TO rakazo_app;
  END IF;
END $$;

-- 资料库条目只属于一个空间：查询漏了过滤条件也看不到别的空间。
ALTER TABLE "bot_library_entries" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "bot_library_entries_tenant" ON "bot_library_entries"
    USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY "bot_library_entries_system" ON "bot_library_entries"
    USING ((SELECT app_rls_bypass()));
