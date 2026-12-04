import React from 'react'
import Taskmanagement from 'components/common/Taskmanagement'

const DesignTask = () => {
  return (
    <div>
      <Taskmanagement
        dependentTeHdrId={null}
        pmId="2"
        docFile="DC014"
        uploadFile="FC013"
        backcomponent="design"
        alwaysShowCreateTask
      />
    </div>
  )
}

export default DesignTask
