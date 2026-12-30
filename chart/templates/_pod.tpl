{{- define "pitchin.pod" -}}
automountServiceAccountToken: false
securityContext: { runAsNonRoot: true, runAsUser: 1000, seccompProfile: { type: RuntimeDefault } }
{{- end }}
{{- define "pitchin.container" -}}
image: {{ .Values.image }}
imagePullPolicy: IfNotPresent
securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: [ALL] } }
envFrom: [{ secretRef: { name: pitchin } }, { secretRef: { name: pitchin-mail, optional: true } }]
env:
  {{- range $k, $v := .Values.env }}
  - { name: {{ $k }}, value: {{ $v | quote }} }
  {{- end }}
{{- end }}
