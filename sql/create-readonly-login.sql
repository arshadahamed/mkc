/*
  A SQL Server login that can only READ the BUSY database. Works on SQL Server 2008 R2 and newer.

  Use it when the website connects to another PC (e.g. the ERP PC's DESKTOP-UJVK4VO\BUSY2008):
  Windows authentication between PCs that are not in a Windows domain is refused
  ("Cannot generate SSPI context"), a SQL login works.

  1. On the ERP PC open SSMS, connect to DESKTOP-UJVK4VO\BUSY2008 as an administrator.
  2. Server properties > Security > "SQL Server and Windows Authentication mode" must be selected
     (restart the SQL Server service after changing it).
  3. Replace the password below, run this script.
  4. In the website: Admin > Database & data > Change connection > SQL Server login.
*/
USE [master];
GO
IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N'mkc_webapp')
    CREATE LOGIN [mkc_webapp] WITH PASSWORD = N'CHANGE-ME-Strong#Password1', CHECK_POLICY = ON, DEFAULT_DATABASE = [BusyComp0021_db12026];
GO
USE [BusyComp0021_db12026];
GO
IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'mkc_webapp')
    CREATE USER [mkc_webapp] FOR LOGIN [mkc_webapp];
-- sp_addrolemember works on 2008 R2 (ALTER ROLE ... ADD MEMBER needs 2012+).
EXEC sp_addrolemember N'db_datareader', N'mkc_webapp';
-- The website never writes, so deny it explicitly.
DENY INSERT, UPDATE, DELETE, ALTER, EXECUTE ON DATABASE::[BusyComp0021_db12026] TO [mkc_webapp];
GO
/*
  When BUSY starts a new financial year (e.g. BusyComp0021_db12027), run the part from
  "USE [BusyComp0021_db12026]" again with the new database name.
*/
