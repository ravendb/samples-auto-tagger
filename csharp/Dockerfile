FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src

COPY ClaimsDesk/ClaimsDesk.csproj ClaimsDesk/
COPY ClaimsDesk.Model/ClaimsDesk.Model.csproj ClaimsDesk.Model/
RUN dotnet restore ClaimsDesk/ClaimsDesk.csproj

COPY . ./
RUN dotnet publish ClaimsDesk/ClaimsDesk.csproj -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app

COPY --from=build /app ./

EXPOSE 5000

ENTRYPOINT ["dotnet", "ClaimsDesk.dll"]
